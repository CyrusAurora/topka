// WeChat mini-program login. The mini-program sends the one-time code from wx.login; the server
// exchanges it with WeChat (code2Session) for the user's OpenID. The AppSecret and the session_key
// stay on the server: session_key is dropped as soon as the response is read and never stored or
// returned. An OpenID already bound signs in; otherwise a one-time bind code links it to an existing
// account, or, when registration is open, a new account is created. The reply carries a normal
// session token, used as "Authorization: Bearer" because wx.request does not keep cookies.
// Off unless WECHAT_MP_APPID and WECHAT_MP_SECRET are set.
import { randomBytes, randomInt } from "node:crypto";
import { sql, type Db, type Tx } from "../db.ts";
import { newUuid, sha256 } from "../lib/ids.ts";
import { createSession } from "./session.ts";
import { registrationMode } from "./register.ts";

async function inTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (db === sql) return (await sql.begin((tx) => fn(tx))) as T;
  const begin = (db as { begin?: (cb: (tx: Tx) => Promise<T>) => Promise<T> }).begin;
  if (typeof begin === "function") return await begin.call(db, fn);
  return fn(db as Tx);
}

const isUniqueViolation = (e: unknown): boolean =>
  typeof e === "object" && e !== null && (e as { code?: unknown }).code === "23505";

const BIND_CODE_TTL_MS = 10 * 60_000;
const BIND_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
const PROVIDER = "wechat_mp";

export function wechatMpConfig(): { appId: string; secret: string; apiBase: string } | null {
  const appId = process.env.WECHAT_MP_APPID?.trim();
  const secret = process.env.WECHAT_MP_SECRET?.trim();
  if (!appId || !secret) return null;
  return { appId, secret, apiBase: (process.env.WECHAT_MP_API_BASE?.trim() || "https://api.weixin.qq.com").replace(/\/$/, "") };
}

export class WechatLoginError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "WechatLoginError";
    this.status = status;
    this.code = code;
  }
}

/** Test hook: replace the HTTPS call to WeChat. */
export type Code2Session = (url: string) => Promise<unknown>;
let code2SessionImpl: Code2Session = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new WechatLoginError(502, "wechat_unavailable", "微信登录暂时不可用，请稍后再试。");
  return res.json();
};
export function setCode2SessionForTests(fn: Code2Session | null): void {
  if (fn) code2SessionImpl = fn;
  else code2SessionImpl = async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new WechatLoginError(502, "wechat_unavailable", "微信登录暂时不可用，请稍后再试。");
    return res.json();
  };
}

async function openidForCode(code: string): Promise<string> {
  const cfg = wechatMpConfig();
  if (!cfg) throw new WechatLoginError(404, "wechat_mp_disabled", "这个实例没有开启微信小程序登录。");
  const q = new URLSearchParams({ appid: cfg.appId, secret: cfg.secret, js_code: code, grant_type: "authorization_code" });
  let body: unknown;
  try {
    body = await code2SessionImpl(cfg.apiBase + "/sns/jscode2session?" + q.toString());
  } catch (e) {
    if (e instanceof WechatLoginError) throw e;
    throw new WechatLoginError(502, "wechat_unavailable", "微信登录暂时不可用，请稍后再试。");
  }
  const r = (body ?? {}) as { openid?: unknown; errcode?: unknown };
  if (typeof r.openid !== "string" || !r.openid || (r.errcode !== undefined && r.errcode !== 0)) {
    throw new WechatLoginError(401, "wechat_code_invalid", "微信登录码无效或已过期，请重试。");
  }
  return r.openid;
}

export type WechatLoginResult =
  | { status: "signed_in"; token: string; userId: string; created: boolean }
  | { status: "needs_binding" };

const normalizeBindCode = (raw: unknown) => (typeof raw === "string" ? raw.toUpperCase().replace(/[\s-]/g, "") : "");

export async function loginWithWechatCode(input: { code: unknown; bindCode?: unknown; createAccount?: unknown; userAgent?: string | null; ip?: string | null }, db: Db = sql): Promise<WechatLoginResult> {
  if (!wechatMpConfig()) throw new WechatLoginError(404, "wechat_mp_disabled", "这个实例没有开启微信小程序登录。");
  const code = typeof input.code === "string" ? input.code.trim() : "";
  if (!code || code.length > 128) throw new WechatLoginError(400, "code_required", "缺少微信登录码。");
  const openid = await openidForCode(code);

  const [bound] = await db<{ user_id: string; status: string }[]>`
    SELECT i.user_id, u.status FROM user_identities i JOIN users u ON u.id = i.user_id
    WHERE i.provider = ${PROVIDER} AND i.subject = ${openid}`;
  if (bound) {
    if (bound.status !== "active") throw new WechatLoginError(403, "account_disabled", "这个账号已停用。");
    const token = await createSession(bound.user_id, { userAgent: input.userAgent, ip: input.ip }, db);
    return { status: "signed_in", token, userId: bound.user_id, created: false };
  }

  const bind = normalizeBindCode(input.bindCode);
  if (bind) {
    if (!/^[A-Z2-9]{8}$/.test(bind)) throw new WechatLoginError(400, "bind_code_invalid", "绑定码不对或已过期。");
    let userId: string | null;
    try {
      userId = await inTx(db, async (tx) => {
        const [row] = await tx<{ user_id: string }[]>`
          UPDATE wechat_bind_codes SET used_at = now()
          WHERE code_hash = ${sha256(bind)} AND used_at IS NULL AND expires_at > now()
          RETURNING user_id`;
        if (!row) return null;
        const [owner] = await tx<{ status: string }[]>`SELECT status FROM users WHERE id = ${row.user_id}`;
        if (!owner || owner.status !== "active") throw new WechatLoginError(403, "account_disabled", "这个账号已停用。");
        const [other] = await tx`SELECT 1 FROM user_identities WHERE provider = ${PROVIDER} AND user_id = ${row.user_id}`;
        if (other) throw new WechatLoginError(409, "account_already_bound", "这个账号已经绑定了另一个微信。");
        await tx`INSERT INTO user_identities (provider, subject, user_id) VALUES (${PROVIDER}, ${openid}, ${row.user_id})`;
        return row.user_id;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new WechatLoginError(409, "account_already_bound", "这个账号已经绑定了另一个微信。");
      throw e;
    }
    if (!userId) throw new WechatLoginError(400, "bind_code_invalid", "绑定码不对或已过期。");
    const token = await createSession(userId, { userAgent: input.userAgent, ip: input.ip }, db);
    return { status: "signed_in", token, userId, created: false };
  }

  if (input.createAccount === true) {
    if (registrationMode() !== "open") throw new WechatLoginError(403, "registration_closed", "这个实例需要邀请，请先在网页注册，再用绑定码绑定。");
    let userId: string;
    let created = true;
    try {
      userId = await inTx(db, async (tx) => {
        const id = newUuid();
        // No email or password: the address is a placeholder that can never receive mail, and the
        // password hash is not a valid hash, so password sign-in can never match it.
        await tx`INSERT INTO users (id, email, password_hash, display_name, locale)
                 VALUES (${id}, ${"wx-" + randomBytes(12).toString("hex") + "@users.noreply.invalid"}, '!', NULL, 'zh-CN')`;
        await tx`INSERT INTO user_identities (provider, subject, user_id) VALUES (${PROVIDER}, ${openid}, ${id})`;
        return id;
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const [existing] = await db<{ user_id: string; status: string }[]>`
        SELECT i.user_id, u.status FROM user_identities i JOIN users u ON u.id = i.user_id
        WHERE i.provider = ${PROVIDER} AND i.subject = ${openid}`;
      if (!existing) throw e;
      if (existing.status !== "active") throw new WechatLoginError(403, "account_disabled", "这个账号已停用。");
      userId = existing.user_id;
      created = false;
    }
    const token = await createSession(userId, { userAgent: input.userAgent, ip: input.ip }, db);
    return { status: "signed_in", token, userId, created };
  }

  return { status: "needs_binding" };
}

/** A signed-in reader creates a one-time code to bind their WeChat. Older unused codes stop working. */
export async function createBindCode(userId: string, db: Db = sql): Promise<{ code: string; expiresAt: string }> {
  let code = "";
  for (let i = 0; i < 8; i++) code += BIND_ALPHABET[randomInt(BIND_ALPHABET.length)];
  const expires = new Date(Date.now() + BIND_CODE_TTL_MS);
  await db`UPDATE wechat_bind_codes SET used_at = now() WHERE user_id = ${userId} AND used_at IS NULL`;
  await db`INSERT INTO wechat_bind_codes (code_hash, user_id, expires_at) VALUES (${sha256(code)}, ${userId}, ${expires})`;
  return { code: code.slice(0, 4) + "-" + code.slice(4), expiresAt: expires.toISOString() };
}

export async function wechatBindingOf(userId: string, db: Db = sql): Promise<boolean> {
  const [row] = await db`SELECT 1 FROM user_identities WHERE provider = ${PROVIDER} AND user_id = ${userId}`;
  return !!row;
}

/** Records subscribe-message grants the mini-program reports after wx.requestSubscribeMessage. */
export async function recordReminderGrants(userId: string, templateIds: unknown, db: Db = sql): Promise<number> {
  const ids = Array.isArray(templateIds) ? [...new Set(templateIds.filter((t): t is string => typeof t === "string" && /^[\w-]{1,80}$/.test(t)))] : [];
  if (!ids.length) return 0;
  const [identity] = await db<{ subject: string }[]>`SELECT subject FROM user_identities WHERE provider = ${PROVIDER} AND user_id = ${userId} LIMIT 1`;
  if (!identity) throw new WechatLoginError(409, "wechat_not_bound", "请先在小程序里登录。");
  const configured = process.env.WECHAT_MP_REMINDER_TEMPLATE_ID?.trim();
  const accepted = configured ? ids.filter((t) => t === configured) : [];
  if (!accepted.length) return 0;
  // At most 14 unused grants per reader, so repeated taps cannot pile up unbounded sends.
  const pending = await pendingReminderGrants(userId, db);
  const room = Math.max(0, 14 - pending);
  const take = accepted.slice(0, room);
  for (const t of take) await db`INSERT INTO wechat_reminder_grants (user_id, openid, template_id) VALUES (${userId}, ${identity.subject}, ${t})`;
  return take.length;
}

export async function pendingReminderGrants(userId: string, db: Db = sql): Promise<number> {
  const [row] = await db<{ n: number }[]>`SELECT count(*)::int AS n FROM wechat_reminder_grants WHERE user_id = ${userId} AND sent_at IS NULL`;
  return row?.n ?? 0;
}
