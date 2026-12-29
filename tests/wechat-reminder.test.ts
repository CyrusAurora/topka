// Morning reminder: one subscribe-message grant per reader per morning, only for a grant made before
// today, only when today's issue has a number, and only when the subscribe-message plugin registered
// a sender. The WeChat calls are stubbed; nothing leaves the machine.
import "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";

process.env.WECHAT_MP_APPID = "wx-test-appid";
process.env.WECHAT_MP_SECRET = "wx-test-secret";
process.env.WECHAT_MP_REMINDER_TEMPLATE_ID = "tmpl-remind";
const { closeDb, sql } = await import("@topka/backend/db");
const rem = await import("@topka/backend/accounts/wechat-reminder");
const plugin = (await import("../examples/plugins/wechat-subscribe-notify/src/index.ts")).default;

after(async () => {
  rem.registerReminderSender(null);
  rem.setWechatFetchForTests(null);
  await closeDb();
});

test("morning reminder sends one grant per reader and records the result", async () => {
  const day = rem.issueDay();
  const uid = "wxr-" + Date.now().toString(36);
  await sql`INSERT INTO users (id, email, password_hash) VALUES (${uid}, ${uid + "@example.com"}, 'x')`;
  await sql`INSERT INTO user_issues (user_id, issue_date, issue_no, cutoff, window_since) VALUES (${uid}, ${day}, 1, now(), now() - interval '1 day')`;
  await sql`INSERT INTO wechat_reminder_grants (user_id, openid, template_id, granted_at) VALUES (${uid}, 'openid-remind', 'tmpl-remind', now() - interval '1 day')`;
  await sql`INSERT INTO wechat_reminder_grants (user_id, openid, template_id, granted_at) VALUES (${uid}, 'openid-remind', 'tmpl-remind', now())`;

  const none = await rem.sendMorningReminders();
  assert.equal(none.skipped, "no_sender");

  const calls: { url: string; body?: string }[] = [];
  rem.setWechatFetchForTests(async (url, init) => {
    calls.push({ url, body: init?.body });
    if (url.includes("/cgi-bin/token")) return { access_token: "ACCESS", expires_in: 7200 };
    return { errcode: 0, errmsg: "ok" };
  });
  const applied = plugin as unknown as { apply?: (ctx: unknown, config: unknown) => unknown };
  // definePlugin stores apply; call it the way the loader does if exposed, else register directly.
  if (typeof applied.apply === "function") applied.apply({}, {});
  else rem.registerReminderSender(rem.sendSubscribeMessage);

  const out = await rem.sendMorningReminders();
  assert.equal(out.skipped, null, JSON.stringify(out));
  assert.equal(out.sent, 1, JSON.stringify(out));
  const send = calls.find((c) => c.url.includes("subscribe/send"));
  assert.ok(send, "subscribe send called");
  const payload = JSON.parse(send!.body ?? "{}") as { touser: string; template_id: string; page: string };
  assert.equal(payload.touser, "openid-remind");
  assert.equal(payload.template_id, "tmpl-remind");
  assert.equal(payload.page, "pages/today/index");
  assert.equal(JSON.stringify(payload).includes("wx-test-secret"), false);

  const rows = await sql<{ result: string | null; sent: boolean }[]>`SELECT result, sent_at IS NOT NULL AS sent FROM wechat_reminder_grants WHERE user_id = ${uid} ORDER BY granted_at`;
  assert.equal(rows.filter((r) => r.sent).length, 1);
  assert.equal(rows.find((r) => r.sent)?.result, "sent");
  assert.equal(rows.find((r) => !r.sent)?.result, null, "today's grant waits for tomorrow");

  const again = await rem.sendMorningReminders();
  assert.equal(again.sent, 0, "the same morning does not send twice");
});
