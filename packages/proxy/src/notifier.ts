/**
 * Server-side webhook push notifier for mobile screen-off & smartwatch delivery
 * (DingTalk, Feishu, or any generic JSON webhook).
 *
 * Runs on the host proxy so alerts arrive via native mobile push channels even
 * when mobile browsers freeze background PWA tabs.
 *
 * Privacy: only sends conversation title + status event (never code or chat body).
 */

import { execFile } from "node:child_process";
import { discovery, rpc } from "./routing.js";

const POLL_INTERVAL_MS = 5_000;
const RUNNING_STATUS = "CASCADE_RUN_STATUS_RUNNING";
const IDLE_STATUS = "CASCADE_RUN_STATUS_IDLE";
const ERROR_STATUS = "CASCADE_RUN_STATUS_ERROR";
const WAITING_STEP_STATUS = "CORTEX_STEP_STATUS_WAITING";

interface NotifierConfig {
  webhookUrl: string;
  portaUrl: string;
  onlyWhenMobileOnline: boolean;
}

export interface PushPayload {
  event: "completed" | "error" | "approval" | "test";
  title: string;
  content: string;
  conversationId?: string;
}

function isTruthyEnv(value: string | undefined): boolean {
  return /^(1|true|yes|on)$/i.test((value ?? "").trim());
}

function resolvePortaUrl(): string {
  const explicit = (process.env.PORTA_NOTIFY_URL ?? "").trim();
  if (explicit) return explicit.replace(/\/+$/, "");

  const cors = (process.env.PORTA_CORS_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const httpsOrigin = cors.find((origin) => origin.startsWith("https://"));
  return (httpsOrigin ?? "").replace(/\/+$/, "");
}

export function getNotifierConfig(): NotifierConfig {
  return {
    webhookUrl: (process.env.PORTA_NOTIFY_WEBHOOK_URL ?? "").trim(),
    portaUrl: resolvePortaUrl(),
    onlyWhenMobileOnline: isTruthyEnv(
      process.env.PORTA_NOTIFY_ONLY_WHEN_MOBILE_ONLINE,
    ),
  };
}

export function isPushNotifierEnabled(): boolean {
  return Boolean(getNotifierConfig().webhookUrl);
}

const TAILSCALE_BINS = [
  "tailscale",
  "C:\\Program Files\\Tailscale\\tailscale.exe",
];

function execTailscaleStatus(bin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      ["status", "--json"],
      { windowsHide: true, timeout: 4_000 },
      (err, stdout) => {
        if (err) reject(err);
        else resolve(String(stdout));
      },
    );
  });
}

/**
 * Returns true if any Android/iOS peer in the local Tailscale tailnet is Online.
 */
export async function isMobileTailscaleOnline(): Promise<boolean> {
  for (const bin of TAILSCALE_BINS) {
    try {
      const raw = await execTailscaleStatus(bin);
      const parsed = JSON.parse(raw) as {
        Peer?: Record<string, { OS?: string; Online?: boolean }>;
      };
      const peers = Object.values(parsed.Peer ?? {});
      return peers.some((peer) => {
        const os = String(peer.OS ?? "").toLowerCase();
        return (os === "android" || os === "ios") && peer.Online === true;
      });
    } catch {
      // Try next candidate
    }
  }
  return false;
}

function truncate(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function buildMarkdownContent(
  summary: string,
  detail: string,
  portaUrl: string,
): string {
  const lines = [
    `**对话**：${summary || "未命名对话"}`,
    `**状态**：${detail}`,
    `**时间**：${new Date().toLocaleTimeString("zh-CN", { hour12: false })}`,
  ];
  if (portaUrl) {
    lines.push("", `[点击打开 Porta](${portaUrl})`);
  }
  return lines.join("\n\n");
}

export async function sendPushNotification(
  payload: PushPayload,
  options?: { bypassMobileCheck?: boolean },
): Promise<{
  sent: boolean;
  skipped?: string;
  channels: string[];
  errors: string[];
}> {
  const cfg = getNotifierConfig();
  const channels: string[] = [];
  const errors: string[] = [];

  if (!cfg.webhookUrl) {
    return { sent: false, channels, errors };
  }

  if (cfg.onlyWhenMobileOnline && !options?.bypassMobileCheck) {
    const mobileOnline = await isMobileTailscaleOnline();
    if (!mobileOnline) {
      return { sent: false, skipped: "mobile_tailscale_offline", channels, errors };
    }
  }

  try {
    const isFeishu =
      cfg.webhookUrl.includes("open.feishu.cn") ||
      cfg.webhookUrl.includes("open.larksuite.com");
    const webhookBody = isFeishu
      ? {
          msg_type: "text",
          content: { text: `${payload.title}\n\n${payload.content}` },
        }
      : {
          event: payload.event,
          title: payload.title,
          content: payload.content,
          conversationId: payload.conversationId,
          url: cfg.portaUrl || undefined,
          // Compatible with DingTalk text webhooks
          msgtype: "text",
          text: { content: `${payload.title}\n\n${payload.content}` },
        };

    const res = await fetch(cfg.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(webhookBody),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => null)) as
      | { code?: number; errcode?: number; msg?: string; errmsg?: string }
      | null;
    const apiErr =
      (data?.code !== undefined && data.code !== 0) ||
      (data?.errcode !== undefined && data.errcode !== 0);
    if (!res.ok || apiErr) {
      errors.push(
        `webhook: HTTP ${res.status} ${data?.msg ?? data?.errmsg ?? ""}`.trim(),
      );
    } else {
      channels.push("webhook");
    }
  } catch (err) {
    errors.push(`webhook: ${(err as Error).message}`);
  }

  if (errors.length > 0) {
    console.warn(`[notifier] Push failed: ${errors.join("; ")}`);
  }

  return { sent: channels.length > 0, channels, errors };
}

function classifyWaitingStep(step: Record<string, unknown>): {
  title: string;
  detail: string;
} {
  const type = String(step.type ?? "");
  const requestedInteraction = step.requestedInteraction as
    | Record<string, unknown>
    | undefined;

  if (
    type === "CORTEX_STEP_TYPE_ASK_QUESTION" ||
    requestedInteraction?.askQuestion
  ) {
    return {
      title: "❓ [Porta] Antigravity 向你提问",
      detail: "智能体正在等待你的回复或选择",
    };
  }

  if (type === "CORTEX_STEP_TYPE_RUN_COMMAND") {
    return {
      title: "⏳ [Porta] Antigravity 等待审批命令",
      detail: "有一条终端命令需要你确认是否允许执行",
    };
  }

  return {
    title: "🔐 [Porta] Antigravity 等待权限审批",
    detail: "有一个文件或工具权限请求需要你确认",
  };
}

let pollTimer: ReturnType<typeof setInterval> | null = null;

export function startPushNotifier(): void {
  if (!isPushNotifierEnabled()) {
    return;
  }

  const cfg = getNotifierConfig();
  console.log(
    `🔔 Server-side webhook notifier enabled${cfg.onlyWhenMobileOnline ? " (only when mobile Tailscale is online)" : ""}`,
  );

  const lastStatusById = new Map<string, string>();
  const notifiedWaitingKeys = new Set<string>();
  let seeded = false;
  let polling = false;

  const pollOnce = async () => {
    if (polling) return;
    polling = true;
    try {
      const instances = await discovery.getInstances();
      if (instances.length === 0) return;

      const currentPortaUrl = getNotifierConfig().portaUrl;
      const seenRunning: Array<{
        id: string;
        summary: string;
        stepCount: number;
        instance: (typeof instances)[number];
      }> = [];

      const results = await Promise.allSettled(
        instances.map(async (inst) => {
          const data = (await rpc.call(
            "GetAllCascadeTrajectories",
            {},
            inst,
          )) as { trajectorySummaries?: Record<string, Record<string, unknown>> };
          return { inst, summaries: data.trajectorySummaries ?? {} };
        }),
      );

      for (const res of results) {
        if (res.status !== "fulfilled") continue;
        const { inst, summaries } = res.value;

        for (const [id, info] of Object.entries(summaries)) {
          const status = String(info.status ?? "");
          const summary = truncate(String(info.summary ?? "未命名对话"), 60);
          const stepCount = Number(info.stepCount ?? 0);
          const prevStatus = lastStatusById.get(id);

          lastStatusById.set(id, status);

          if (!seeded) continue;

          if (prevStatus === RUNNING_STATUS && status === IDLE_STATUS) {
            void sendPushNotification({
              event: "completed",
              title: "✅ [Porta] Antigravity 任务已完成",
              content: buildMarkdownContent(
                summary,
                "任务已执行完毕，请查看结果",
                currentPortaUrl,
              ),
              conversationId: id,
            });
          } else if (prevStatus === RUNNING_STATUS && status === ERROR_STATUS) {
            void sendPushNotification({
              event: "error",
              title: "❌ [Porta] Antigravity 任务出错",
              content: buildMarkdownContent(
                summary,
                "任务执行遇到错误并已停止",
                currentPortaUrl,
              ),
              conversationId: id,
            });
          }

          if (status === RUNNING_STATUS && stepCount > 0) {
            seenRunning.push({ id, summary, stepCount, instance: inst });
          }
        }
      }

      if (!seeded) {
        seeded = true;
        return;
      }

      // Check trailing steps of running conversations for WAITING approvals
      for (const item of seenRunning) {
        const startIndex = Math.max(0, item.stepCount - 5);
        try {
          const stepRes = (await rpc.call(
            "GetCascadeTrajectorySteps",
            {
              cascadeId: item.id,
              startIndex,
              endIndex: item.stepCount,
            },
            item.instance,
          )) as { steps?: Record<string, unknown>[] };

          const steps = stepRes.steps ?? [];
          for (let i = 0; i < steps.length; i++) {
            const step = steps[i];
            if (step.status !== WAITING_STEP_STATUS) continue;

            const absIndex = startIndex + i;
            const key = `${item.id}:${absIndex}:${String(step.type ?? "")}`;
            if (notifiedWaitingKeys.has(key)) continue;
            notifiedWaitingKeys.add(key);

            if (notifiedWaitingKeys.size > 500) {
              const first = notifiedWaitingKeys.values().next().value;
              if (first) notifiedWaitingKeys.delete(first);
            }

            const { title, detail } = classifyWaitingStep(step);
            void sendPushNotification({
              event: "approval",
              title,
              content: buildMarkdownContent(item.summary, detail, currentPortaUrl),
              conversationId: item.id,
            });
          }
        } catch {
          // Best-effort; ignore transient step fetch errors
        }
      }
    } catch {
      // Best-effort; ignore transient discovery errors
    } finally {
      polling = false;
    }
  };

  void pollOnce();
  pollTimer = setInterval(() => {
    void pollOnce();
  }, POLL_INTERVAL_MS);
  pollTimer.unref?.();
}

export function stopPushNotifier(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}
