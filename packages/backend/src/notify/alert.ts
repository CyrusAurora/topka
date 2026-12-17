// Operations alerts go to every registered channel (built in: the alert webhook, then the Feishu alert
// chat; see ../builtin/notify.ts). Alerts never go to content groups.
import type { NotifyResult } from "@topka/plugin-sdk";
import { config } from "../config.ts";
import { bootKernel } from "../kernel.ts";
import { notifiers } from "./channels.ts";

/**
 * Sends one operations alert to every channel, in order.
 * "failed" means a configured channel did not take it and none did (the caller keeps it open and
 * tries again); "skipped" means a channel held it back on purpose (dedupe or rate limit);
 * "disabled" means no channel is set up.
 */
export async function sendAlert(title: string, lines: string[], now = Date.now()): Promise<"sent" | "skipped" | "disabled" | "failed"> {
  await bootKernel();
  // Production needs no label; any other environment that has sending on says which one it is.
  const label = config.environmentName === "production" ? "" : "【" + config.environmentName + "】";
  const text = label + title + "\n" + lines.join("\n");
  const results: NotifyResult[] = [];
  for (const channel of notifiers()) {
    try {
      results.push(await channel.send({ text, now }));
    } catch (e) {
      console.log(JSON.stringify({ level: "error", msg: "alert channel failed", channel: channel.channel, error: (e as Error).message }));
      results.push("failed");
    }
  }
  if (results.every((r) => r === "disabled")) {
    console.log(JSON.stringify({ level: "warn", msg: "alert (not sent: no ALERT_WEBHOOK_URL and FEISHU_INTERNAL_ENABLED is off)", title, lines }));
    return "disabled";
  }
  const sent = results.includes("sent");
  if (results.includes("failed")) return sent ? "sent" : "failed";
  return sent ? "sent" : "skipped";
}
