import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile, execFileSync } from "node:child_process";
import {
  commandName,
  ensureLogsDir,
  loadEnvFile,
  spawnLoggedProcess,
  terminateChild,
  waitForExit,
} from "./common.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
process.chdir(repoRoot);

loadEnvFile();

// Never route local loopback / Tailscale traffic through an HTTP proxy.
for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"]) {
  delete process.env[key];
}

// Discover Tailscale IPv4 address (check PATH first, then common Windows install paths).
let tailscaleIp;
const tailscaleCandidates = [
  "tailscale",
  "C:\\Program Files\\Tailscale\\tailscale.exe",
];
for (const bin of tailscaleCandidates) {
  try {
    tailscaleIp = execFileSync(bin, ["ip", "-4"], { encoding: "utf8", windowsHide: true })
      .trim()
      .split(/\r?\n/)[0]
      .trim();
    if (tailscaleIp) break;
  } catch {
    // try next candidate
  }
}
if (!tailscaleIp || !/^\d{1,3}(\.\d{1,3}){3}$/.test(tailscaleIp)) {
  console.error(
    "错误：无法获取有效的 Tailscale IPv4 地址，请先确认电脑已安装并登录 Tailscale。",
  );
  process.exit(1);
}

const proxyPort = process.env.PORTA_PORT || "3170";
const webPort = process.env.PORTA_WEB_PORT || "3070";
const tailscaleOrigin = `http://${tailscaleIp}:${webPort}`;
const watchAntigravity = process.argv.includes("--watch-antigravity");

// Discover MagicDNS hostname (e.g. your-host.ts.net) for Tailscale HTTPS serve.
let tailscaleDnsName = "";
for (const bin of tailscaleCandidates) {
  try {
    const raw = execFileSync(bin, ["status", "--json"], { encoding: "utf8", windowsHide: true });
    const parsed = JSON.parse(raw);
    const dns = String(parsed?.Self?.DNSName || "").replace(/\.$/, "");
    if (dns) {
      tailscaleDnsName = dns;
      break;
    }
  } catch {
    // try next candidate
  }
}

const corsOrigins = [
  process.env.PORTA_CORS_ORIGINS,
  tailscaleOrigin,
  ...(tailscaleDnsName ? [`https://${tailscaleDnsName}`, `http://${tailscaleDnsName}:${webPort}`] : []),
].filter(Boolean).join(",");

const allowedHosts = [
  process.env.PORTA_ALLOWED_HOSTS,
  tailscaleIp,
  tailscaleDnsName,
].filter(Boolean).join(",");

const sharedEnv = {
  NODE_ENV: "production",
  PORTA_HOST: "127.0.0.1",
  PORTA_PORT: proxyPort,
  PORTA_WEB_PORT: webPort,
  PORTA_CORS_ORIGINS: corsOrigins,
  PORTA_ALLOWED_HOSTS: allowedHosts,
};

const logsDir = ensureLogsDir();
const runners = [
  spawnLoggedProcess(
    "proxy",
    commandName("pnpm"),
    ["--filter", "@porta/proxy", "start"],
    path.join(logsDir, "proxy.log"),
    sharedEnv,
  ),
  spawnLoggedProcess(
    "web",
    commandName("pnpm"),
    ["--filter", "@porta/web", "preview"],
    path.join(logsDir, "web.log"),
    sharedEnv,
  ),
];

console.log(
  `\n✓ Porta 生产版（Tailscale HTTPS 专享）已启动：\n` +
    (tailscaleDnsName
      ? `  📱 手机浏览器打开：https://${tailscaleDnsName}\n`
      : `  📱 手机浏览器打开：${tailscaleOrigin}\n`) +
    `  🔌 本地前端/后端： http://127.0.0.1:${webPort} / :${proxyPort}\n` +
    `  🔒 仅监听本机回环并由 Tailscale Serve 加密转发，零公网暴露。\n` +
    (watchAntigravity ? "  👀 已开启联动监控：Antigravity 退出后将自动关闭 Porta。\n" : ""),
);

let shuttingDown = false;
let watchTimer = null;

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (watchTimer) clearInterval(watchTimer);

  await Promise.all(runners.map(({ child }) => terminateChild(child)));
  await Promise.all(
    runners.map(
      ({ logStream }) =>
        new Promise((resolve) => {
          logStream.end(resolve);
        }),
    ),
  );
  process.exit(code);
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    void shutdown(0);
  });
}

function isAntigravityRunning() {
  return new Promise((resolve) => {
    execFile(
      "tasklist",
      ["/FI", "IMAGENAME eq Antigravity.exe", "/FO", "CSV", "/NH"],
      { windowsHide: true, timeout: 5000 },
      (err, stdout) => {
        if (err) {
          resolve(true); // Fail-safe: don't kill on transient tasklist error
          return;
        }
        resolve(/Antigravity\.exe/i.test(String(stdout)));
      },
    );
  });
}

if (watchAntigravity) {
  let everSeen = false;
  let missCount = 0;
  const startedAt = Date.now();

  watchTimer = setInterval(async () => {
    if (shuttingDown) return;
    const running = await isAntigravityRunning();
    if (running) {
      everSeen = true;
      missCount = 0;
      return;
    }
    // Wait up to 30s for Antigravity.exe to appear right after launch
    if (!everSeen && Date.now() - startedAt < 30_000) return;
    missCount += 1;
    // Require 2 consecutive misses (~10s) to avoid exiting during app restart/reload
    if (missCount >= 2) {
      void shutdown(0);
    }
  }, 5_000);
}

const exits = runners.map(async ({ child }, index) => ({
  index,
  ...(await waitForExit(child)),
}));

const firstExit = await Promise.race(exits);
if (!shuttingDown) {
  const label = firstExit.index === 0 ? "proxy" : "web";
  const code = typeof firstExit.code === "number" ? firstExit.code : 1;
  console.error(`${label} 进程异常退出`);
  await shutdown(code);
}
