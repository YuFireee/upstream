/**
 * Porta Proxy Server
 *
 * Hono HTTP server that provides a stable REST API over the
 * Antigravity Language Server's dynamic Connect RPC endpoint.
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { createAdaptorServer } from "@hono/node-server";

import { discovery, extractTargetAppDataDir } from "./routing.js";
import { registerConversationRoutes } from "./routes/conversations.js";
import { registerModelRoutes } from "./routes/models.js";
import { registerWorkspaceRoutes } from "./routes/workspaces.js";
import { registerFileRoutes } from "./routes/files.js";
import { registerSearchRoutes } from "./routes/search.js";
import { registerRpcPassthroughRoutes } from "./routes/rpcPassthrough.js";
import {
  assertSupportedListenHost,
  formatListenAddress,
  resolveProxyHost,
} from "./exposure.js";
import { getAllowedOrigins, resolveCorsOrigin } from "./origins.js";
import { setupWebSocket } from "./ws.js";
import { stopStandaloneCore } from "./core-manager.js";
import {
  getNotifierConfig,
  isMobileTailscaleOnline,
  isPushNotifierEnabled,
  sendPushNotification,
  startPushNotifier,
  stopPushNotifier,
} from "./notifier.js";

const PORT = parseInt(process.env.PORTA_PORT ?? "3170", 10);
const HOST = resolveProxyHost();

assertSupportedListenHost(HOST, process.env);

const app = new Hono();

// ── Middleware ──

const ALLOWED_ORIGINS = getAllowedOrigins();

app.use(
  "*",
  cors({
    origin: (origin) => resolveCorsOrigin(origin, ALLOWED_ORIGINS),
  }),
);

// ── Health ──

app.get("/api/health", async (c) => {
  const instances = await discovery.getInstances(
    false,
    extractTargetAppDataDir(c),
  );
  return c.json({
    status: "ok",
    proxy: { port: PORT, uptime: process.uptime() },
    languageServers: instances.map((i) => ({
      pid: i.pid,
      httpsPort: i.httpsPort,
      workspaceId: i.workspaceId,
      appDataDir: i.appDataDir,
      source: i.source,
    })),
  });
});

// ── Server-side push notifications ──

app.get("/api/notify/status", async (c) => {
  const cfg = getNotifierConfig();
  const mobileOnline = cfg.onlyWhenMobileOnline
    ? await isMobileTailscaleOnline()
    : null;
  return c.json({
    enabled: isPushNotifierEnabled(),
    webhookConfigured: Boolean(cfg.webhookUrl),
    onlyWhenMobileOnline: cfg.onlyWhenMobileOnline,
    mobileOnline,
    portaUrl: cfg.portaUrl || null,
  });
});

app.post("/api/notify/test", async (c) => {
  if (!isPushNotifierEnabled()) {
    return c.json(
      {
        ok: false,
        error: "未配置推送通道，请在 .env 中设置 PORTA_NOTIFY_WEBHOOK_URL 后重启服务。",
      },
      400,
    );
  }
  const cfg = getNotifierConfig();
  const mobileOnline = cfg.onlyWhenMobileOnline
    ? await isMobileTailscaleOnline()
    : null;
  const result = await sendPushNotification(
    {
      event: "test",
      title: "🔔 [Porta] 推送测试成功",
      content: [
        "**状态**：电脑端 Porta 推送通道工作正常，手机息屏与手表均可实时收到提醒！",
        `**时间**：${new Date().toLocaleTimeString("zh-CN", { hour12: false })}`,
        ...(cfg.portaUrl ? ["", `[点击打开 Porta](${cfg.portaUrl})`] : []),
      ].join("\n\n"),
    },
    { bypassMobileCheck: true },
  );
  return c.json({ ok: result.sent, mobileOnline, ...result }, result.sent ? 200 : 502);
});

// ── Routes ──

registerConversationRoutes(app);
registerModelRoutes(app);
registerWorkspaceRoutes(app);
registerFileRoutes(app);
registerSearchRoutes(app);
registerRpcPassthroughRoutes(app);

// ── Start ──

const listenAddress = formatListenAddress(HOST, PORT);

console.log(`🚀 Porta proxy starting on ${listenAddress}`);

const server = createAdaptorServer({ fetch: app.fetch, port: PORT });

setupWebSocket(server, PORT, ALLOWED_ORIGINS);

void discovery
  .getInstances()
  .then((instances) => {
    if (instances.length > 0) return;

    console.warn(
      `⚠️ No Antigravity Language Server instances discovered. Make sure Antigravity is running.`,
    );
  })
  .catch((err) => {
    console.warn(`⚠️ Initial discovery failed: ${(err as Error).message}`);
  });

server.listen(PORT, HOST, () => {
  console.log(`✅ Porta proxy listening on ${listenAddress}`);
  startPushNotifier();
});

process.on("SIGTERM", () => {
  stopPushNotifier();
  stopStandaloneCore();
  process.exit(0);
});

process.on("SIGINT", () => {
  stopPushNotifier();
  stopStandaloneCore();
  process.exit(0);
});
