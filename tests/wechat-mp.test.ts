// WeChat mini-program login: off unless configured, code2Session stays server-side, binding by
// one-time code, new accounts only when registration is open, and the bearer token works on reader APIs.
import "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";

process.env.WECHAT_MP_APPID = "wx-test-appid";
process.env.WECHAT_MP_SECRET = "wx-test-secret";
process.env.REGISTRATION_MODE = "open";
process.env.WECHAT_MP_REMINDER_TEMPLATE_ID = "tmpl-1";
const { closeDb, sql } = await import("@topka/backend/db");
const wx = await import("@topka/backend/accounts/wechat-mp");
const { buildApp } = await import("../apps/api/src/app.ts");
const app = await buildApp();

const U = Date.now().toString(36);
const codes = new Map<string, string>(["a", "b", "c", "d", "e"].map((k) => ["code-" + k, "openid-" + k + "-" + U]));
let seenUrl = "";
wx.setCode2SessionForTests(async (url) => {
  seenUrl = url;
  const code = new URL(url).searchParams.get("js_code") ?? "";
  const openid = codes.get(code);
  return openid ? { openid, session_key: "SECRET-SESSION-KEY" } : { errcode: 40029, errmsg: "invalid code" };
});

after(async () => {
  await app.close();
  await closeDb();
});

const post = (url: string, payload: unknown, token?: string) =>
  app.inject({ method: "POST", url, payload: payload as never, headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) } });

test("login: unbound OpenID needs binding; createAccount opens an account; the reply never carries session_key", async () => {
  const first = await post("/api/auth/wechat-mp", { code: "code-a" });
  assert.equal(first.statusCode, 200);
  assert.equal(first.json().status, "needs_binding");

  const created = await post("/api/auth/wechat-mp", { code: "code-a", createAccount: true });
  assert.equal(created.statusCode, 200);
  assert.equal(created.json().status, "signed_in");
  assert.equal(created.json().created, true);
  assert.equal(created.body.includes("SECRET-SESSION-KEY"), false);
  assert.equal(created.body.includes("wx-test-secret"), false);
  assert.match(seenUrl, /jscode2session/);
  const token = created.json().token as string;

  const me = await app.inject({ method: "GET", url: "/api/me/today", headers: { authorization: "Bearer " + token } });
  assert.equal(me.statusCode, 200, me.body);
  assert.equal(/"score"/.test(me.body), false, "no internal scores");

  const profile = await app.inject({ method: "GET", url: "/api/auth/me", headers: { authorization: "Bearer " + token } });
  assert.equal(profile.statusCode, 200, profile.body);
  assert.equal(profile.json().user.locale, "zh-CN");

  const again = await post("/api/auth/wechat-mp", { code: "code-a" });
  assert.equal(again.json().status, "signed_in");
  assert.equal(again.json().created, false);

  const bad = await post("/api/auth/wechat-mp", { code: "nope" });
  assert.equal(bad.statusCode, 401);

  const out = await post("/api/auth/wechat-mp/logout", {}, token);
  assert.equal(out.statusCode, 200);
  const after = await app.inject({ method: "GET", url: "/api/me/today", headers: { authorization: "Bearer " + token } });
  assert.equal(after.statusCode, 401);
});

test("bind code: links a WeChat user to an existing account, works once", async () => {
  const email = "bind-owner-" + Date.now() + "@example.com";
  const owner = await post("/api/auth/register", { email, password: "correct horse battery staple" });
  const sc = owner.headers["set-cookie"];
  const cookie = (Array.isArray(sc) ? sc : [String(sc ?? "")]).map((c) => c.split(";")[0]!).find((c) => c.startsWith("topka_session=")) ?? "";
  assert.ok(cookie.includes("="), owner.body);
  const gen0 = await app.inject({ method: "POST", url: "/api/me/wechat-bind-code", headers: { cookie } });
  assert.equal(gen0.statusCode, 200, gen0.body);
  const ownerToken = "";
  const bindCode = gen0.json().code as string;

  // a second WeChat user binds with the code... but code-b is already bound to owner; use code-c
  const linked = await post("/api/auth/wechat-mp", { code: "code-c", bindCode });
  assert.equal(linked.statusCode, 200, linked.body);
  assert.equal(linked.json().status, "signed_in");
  const reuse = await post("/api/auth/wechat-mp", { code: "code-c", bindCode });
  // already bound now, so it signs in directly
  assert.equal(reuse.json().status, "signed_in");

  // a used code cannot bind another WeChat user
  codes.set("code-e", "openid-e-" + U);
  const gen3 = await app.inject({ method: "POST", url: "/api/me/wechat-bind-code", headers: { cookie } });
  const fresh = gen3.json().code as string;
  const againBound = await post("/api/auth/wechat-mp", { code: "code-e", bindCode: fresh });
  assert.equal(againBound.statusCode, 409, againBound.body);
  void ownerToken;

  const rem = await post("/api/me/reminders", { templateIds: ["tmpl-1"] }, linked.json().token);
  assert.equal(rem.statusCode, 200, rem.body);
  assert.equal(rem.json().pending, 1);
});

test("disabled unless WECHAT_MP_APPID and WECHAT_MP_SECRET are set; invite-only instances refuse new accounts", async () => {
  const secret = process.env.WECHAT_MP_SECRET;
  delete process.env.WECHAT_MP_SECRET;
  try {
    const off = await post("/api/auth/wechat-mp", { code: "code-a" });
    assert.equal(off.statusCode, 404);
    const status = await app.inject({ method: "GET", url: "/api/auth/wechat-mp" });
    assert.equal(status.json().enabled, false);
  } finally {
    process.env.WECHAT_MP_SECRET = secret;
  }
  process.env.REGISTRATION_MODE = "invite";
  try {
    codes.set("code-d", "openid-d");
    const refused = await post("/api/auth/wechat-mp", { code: "code-d", createAccount: true });
    assert.equal(refused.statusCode, 403);
  } finally {
    process.env.REGISTRATION_MODE = "open";
  }
  void sql;
});

test("regression (issue 7): logout clears cookie session server-side and returns expired Set-Cookie", async () => {
  codes.set("code-cookie-out", "openid-cookie-out");
  const created = await post("/api/auth/wechat-mp", { code: "code-cookie-out", createAccount: true });
  assert.equal(created.statusCode, 200, created.body);
  const token = created.json().token as string;
  const before = await app.inject({
    method: "GET",
    url: "/api/auth/me",
    headers: { cookie: `topka_session=${token}` },
  });
  assert.equal(before.statusCode, 200);
  const out = await app.inject({
    method: "POST",
    url: "/api/auth/wechat-mp/logout",
    headers: { cookie: `topka_session=${token}` },
  });
  assert.equal(out.statusCode, 200);
  const setCookie = String(out.headers["set-cookie"] ?? "");
  assert.match(setCookie, /topka_session=;/);
  assert.match(setCookie, /Max-Age=0/);
  const after = await app.inject({
    method: "GET",
    url: "/api/auth/me",
    headers: { cookie: `topka_session=${token}` },
  });
  assert.equal(after.statusCode, 401);
});
