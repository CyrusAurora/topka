// Morning reminder over WeChat subscribe messages. A reader who tapped "明早提醒我" in the
// mini-program left one grant per accepted subscription (wechat_reminder_grants); WeChat allows one
// message per grant. Each morning, after the day's issue is fixed (08:00 Asia/Taipei), one grant per
// reader is used to tell them today's issue is ready. Grants made today wait for the next morning.
// The sender is a plugin (examples/plugins/wechat-subscribe-notify); without it nothing is sent and
// grants stay pending. The AppSecret and access_token stay on the server.
import { sql, type Db } from "../db.ts";
import { wechatMpConfig } from "./wechat-mp.ts";

export interface ReminderMessage {
  openid: string;
  templateId: string;
  /** Local issue date, YYYY-MM-DD. */
  date: string;
  issueNo: number | null;
  itemCount: number;
}

export type ReminderSendResult = "sent" | "refused" | "failed";
export type ReminderSender = (message: ReminderMessage) => Promise<ReminderSendResult>;

let sender: ReminderSender | null = null;
export function registerReminderSender(fn: ReminderSender | null): void {
  sender = fn;
}

/** Today's date in Asia/Taipei (the issue day), YYYY-MM-DD. */
export function issueDay(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export async function sendMorningReminders(now = new Date(), db: Db = sql): Promise<{ sent: number; refused: number; failed: number; skipped: string | null }> {
  const out = { sent: 0, refused: 0, failed: 0, skipped: null as string | null };
  if (!sender) return { ...out, skipped: "no_sender" };
  if (!wechatMpConfig()) return { ...out, skipped: "disabled" };
  const templateId = process.env.WECHAT_MP_REMINDER_TEMPLATE_ID?.trim();
  if (!templateId) return { ...out, skipped: "no_template" };
  const day = issueDay(now);

  // One grant per reader: the oldest unused one made before today's issue day began.
  const rows = await db<{ id: string; user_id: string; openid: string; issue_no: number | null; items: number }[]>`
    SELECT DISTINCT ON (g.user_id) g.id::text AS id, g.user_id, g.openid, i.issue_no,
           (SELECT count(*)::int FROM user_issue_items ui WHERE ui.user_id = i.user_id AND ui.issue_date = i.issue_date) AS items
    FROM wechat_reminder_grants g
    JOIN users u ON u.id = g.user_id AND u.status = 'active'
    JOIN user_issues i ON i.user_id = g.user_id AND i.issue_date = ${day}::date AND i.issue_no IS NOT NULL
    WHERE g.sent_at IS NULL AND g.template_id = ${templateId}
      AND g.granted_at < (${day}::date)::timestamp AT TIME ZONE 'Asia/Taipei'
    ORDER BY g.user_id, g.granted_at, g.id`;

  for (const row of rows) {
    // Claim first so two workers never send the same grant twice.
    const claimed = await db`UPDATE wechat_reminder_grants SET sent_at = now(), result = 'sending' WHERE id = ${row.id} AND sent_at IS NULL RETURNING id`;
    if (!claimed.length) continue;
    let result: ReminderSendResult;
    try {
      result = await sender({ openid: row.openid, templateId, date: day, issueNo: row.issue_no, itemCount: row.items });
    } catch {
      result = "failed";
    }
    if (result === "failed") {
      // Try again on the next run.
      await db`UPDATE wechat_reminder_grants SET sent_at = NULL, result = 'failed' WHERE id = ${row.id}`;
      out.failed++;
    } else {
      await db`UPDATE wechat_reminder_grants SET result = ${result} WHERE id = ${row.id}`;
      out[result]++;
    }
  }
  return out;
}

// --- WeChat API used by the subscribe-message plugin -------------------------------------------

type JsonFetch = (url: string, init?: { method?: string; body?: string }) => Promise<unknown>;
let jsonFetch: JsonFetch = async (url, init) => {
  const res = await fetch(url, { method: init?.method ?? "GET", body: init?.body, headers: init?.body ? { "content-type": "application/json" } : undefined, signal: AbortSignal.timeout(10_000) });
  return res.json();
};
export function setWechatFetchForTests(fn: JsonFetch | null): void {
  jsonFetch = fn ?? (async (url, init) => {
    const res = await fetch(url, { method: init?.method ?? "GET", body: init?.body, headers: init?.body ? { "content-type": "application/json" } : undefined, signal: AbortSignal.timeout(10_000) });
    return res.json();
  });
  cachedToken = null;
}

let cachedToken: { token: string; expiresAt: number } | null = null;

async function accessToken(): Promise<string | null> {
  const cfg = wechatMpConfig();
  if (!cfg) return null;
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token;
  const q = new URLSearchParams({ grant_type: "client_credential", appid: cfg.appId, secret: cfg.secret });
  const body = (await jsonFetch(cfg.apiBase + "/cgi-bin/token?" + q.toString())) as { access_token?: unknown; expires_in?: unknown } | null;
  if (!body || typeof body.access_token !== "string") return null;
  const ttl = typeof body.expires_in === "number" ? body.expires_in : 7200;
  cachedToken = { token: body.access_token, expiresAt: Date.now() + ttl * 1000 };
  return cachedToken.token;
}

/** Template data: keys must match the operator's template. Defaults suit a template with thing1 and time2. */
export function reminderData(message: ReminderMessage): Record<string, { value: string }> {
  const raw = process.env.WECHAT_MP_REMINDER_DATA?.trim();
  const fill = (v: string) => v.replaceAll("{date}", message.date).replaceAll("{count}", String(message.itemCount)).replaceAll("{no}", message.issueNo == null ? "" : String(message.issueNo));
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string>;
      return Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, { value: fill(String(v)).slice(0, 20) }]));
    } catch {
      // fall through to the default
    }
  }
  const title = message.itemCount > 0 ? `今天这一期有 ${message.itemCount} 条` : "今天这一期出来了";
  return { thing1: { value: title.slice(0, 20) }, time2: { value: message.date } };
}

export async function sendSubscribeMessage(message: ReminderMessage): Promise<ReminderSendResult> {
  const cfg = wechatMpConfig();
  if (!cfg) return "failed";
  try {
    const token = await accessToken();
    if (!token) return "failed";
    const body = (await jsonFetch(cfg.apiBase + "/cgi-bin/message/subscribe/send?access_token=" + encodeURIComponent(token), {
      method: "POST",
      body: JSON.stringify({ touser: message.openid, template_id: message.templateId, page: "pages/today/index", data: reminderData(message), miniprogram_state: process.env.WECHAT_MP_STATE?.trim() || "formal" }),
    })) as { errcode?: unknown } | null;
    const code = body && typeof body.errcode === "number" ? body.errcode : body ? 0 : -1;
    if (code === 0) return "sent";
    // 43101: the user refused or the subscription is gone. 40003: bad openid. Do not retry those.
    if (code === 43101 || code === 40003) return "refused";
    if (code === 40001 || code === 42001 || code === 40014) cachedToken = null;
    return "failed";
  } catch {
    return "failed";
  }
}
