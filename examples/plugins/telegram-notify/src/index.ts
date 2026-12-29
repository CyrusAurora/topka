// Telegram alert channel plugin: sends operations alerts (including the daily system report) to a
// Telegram chat. Load it with:
//   TOPKA_PLUGINS=examples/plugins/telegram-notify
// Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in the worker's environment. See README.md.
import { createHash } from "node:crypto";
import { definePlugin, z } from "@topka/plugin-sdk";

const HOUR_MS = 3600_000;
const DEDUPE_MS = 30 * 60_000;

export default definePlugin({
  name: "topka-plugin-telegram-notify",
  inject: ["notify"],
  config: z.object({ chatId: z.string().optional(), apiBase: z.string().url().optional(), maxPerHour: z.number().int().positive().optional() }).strict().default({}),
  apply(ctx, config) {
    const sends: Array<{ at: number; hash: string }> = [];
    ctx.notify.register({
      channel: "telegram",
      async send({ text, now }) {
        const cfg = config ?? {};
        const token = process.env.TELEGRAM_BOT_TOKEN;
        const chatId = cfg.chatId ?? process.env.TELEGRAM_CHAT_ID;
        if (!token || !chatId) return "disabled";
        const apiBase = cfg.apiBase ?? process.env.TELEGRAM_API_BASE ?? "https://api.telegram.org";
        const maxPerHour = cfg.maxPerHour ?? (Number(process.env.TELEGRAM_MAX_PER_HOUR) > 0 ? Number(process.env.TELEGRAM_MAX_PER_HOUR) : 20);

        for (let i = sends.length - 1; i >= 0; i--) {
          if (now - sends[i]!.at >= HOUR_MS) sends.splice(i, 1);
        }
        const hash = createHash("sha256").update(text).digest("hex");
        if (sends.some((s) => s.hash === hash && now - s.at < DEDUPE_MS)) return "deduped";
        if (sends.length >= maxPerHour) return "limited";

        try {
          const res = await ctx.fetch(apiBase.replace(/\/$/, "") + "/bot" + token + "/sendMessage", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000), disable_web_page_preview: true }),
            timeoutMs: 15000,
          });
          if (!res.ok) {
            ctx.logger.warn("telegram-notify: Bot API returned non-ok status", { status: res.status });
            return "failed";
          }
          let body: { ok?: boolean } | null = null;
          try {
            const raw = typeof res.text === "function" ? res.text() : "";
            body = raw ? JSON.parse(raw) as { ok?: boolean } : res.json<{ ok?: boolean }>();
          } catch {
            try {
              body = res.json<{ ok?: boolean }>();
            } catch {
              return "failed";
            }
          }
          if (body?.ok === true) {
            sends.push({ at: now, hash });
            return "sent";
          }
          ctx.logger.warn("telegram-notify: Bot API reported ok=false");
          return "failed";
        } catch (error) {
          const msg = (error instanceof Error ? error.message : String(error)).replaceAll(token, "[REDACTED]");
          ctx.logger.warn("telegram-notify: request failed", { error: msg });
          return "failed";
        }
      },
    });
  },
});
