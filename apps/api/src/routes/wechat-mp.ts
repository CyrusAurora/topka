// WeChat mini-program login and reminders. See packages/backend/src/accounts/wechat-mp.ts.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { cookie, parseCookies } from "@topka/backend/admin/auth";
import { resolveSession, destroySession, SESSION_COOKIE, type SessionUser } from "@topka/backend/accounts/session";
import {
  createBindCode, loginWithWechatCode, pendingReminderGrants, recordReminderGrants, wechatBindingOf, wechatMpConfig, WechatLoginError,
} from "@topka/backend/accounts/wechat-mp";
import { registrationMode } from "@topka/backend/accounts/register";
import { LIMITS } from "../http/rate-limit.ts";
import { sendProblem } from "../http/respond.ts";

/** The signed-in reader: the session cookie, or "Authorization: Bearer <session token>" (mini-program). */
export async function readerOf(req: FastifyRequest): Promise<SessionUser | null> {
  const header = req.headers.authorization;
  const m = typeof header === "string" ? /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(header.trim()) : null;
  if (m && !m[1]!.startsWith("tk_mcp_")) {
    const user = await resolveSession(m[1]);
    if (user) return user;
  }
  return resolveSession(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
}

function bearerOf(req: FastifyRequest): string | undefined {
  const header = req.headers.authorization;
  const m = typeof header === "string" ? /^Bearer\s+(\S+)$/.exec(header.trim()) : null;
  return m?.[1];
}

async function fail(req: FastifyRequest, reply: FastifyReply, e: unknown) {
  if (e instanceof WechatLoginError) return sendProblem(req, reply, { status: e.status, code: e.code, detail: e.message });
  throw e;
}

export function registerWechatMp(app: FastifyInstance) {
  app.get("/api/auth/wechat-mp", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    return { enabled: !!wechatMpConfig(), registrationOpen: registrationMode() === "open", reminderTemplateId: process.env.WECHAT_MP_REMINDER_TEMPLATE_ID?.trim() || null };
  });

  app.post("/api/auth/wechat-mp", { config: { rateLimit: LIMITS.secret } }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const b = (req.body ?? {}) as Record<string, unknown>;
    try {
      const out = await loginWithWechatCode({ code: b.code, bindCode: b.bindCode, createAccount: b.createAccount, userAgent: req.headers["user-agent"] ?? null, ip: req.ip });
      if (out.status === "needs_binding") return reply.code(200).send({ status: "needs_binding", registrationOpen: registrationMode() === "open" });
      return { status: "signed_in", token: out.token, created: out.created };
    } catch (e) {
      return fail(req, reply, e);
    }
  });

  // Sign out of the mini-program (bearer) and same-origin H5 (cookie): both sessions are deleted.
  app.post("/api/auth/wechat-mp/logout", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const bearer = bearerOf(req);
    const cookieToken = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (bearer) await destroySession(bearer);
    if (cookieToken && cookieToken !== bearer) await destroySession(cookieToken);
    if (cookieToken) {
      const secure = req.protocol === "https" || String(req.headers["x-forwarded-proto"] ?? "").split(",")[0]?.trim() === "https";
      reply.header("Set-Cookie", cookie(SESSION_COOKIE, "", 0, secure));
    }
    return { ok: true };
  });

  app.post("/api/me/wechat-bind-code", { config: { rateLimit: LIMITS.secret } }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const user = await readerOf(req);
    if (!user) return sendProblem(req, reply, { status: 401, code: "unauthorized", detail: "请先登录。" });
    if (!wechatMpConfig()) return sendProblem(req, reply, { status: 404, code: "wechat_mp_disabled", detail: "这个实例没有开启微信小程序登录。" });
    return { ...(await createBindCode(user.id)), bound: await wechatBindingOf(user.id) };
  });

  app.get("/api/me/reminders", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const user = await readerOf(req);
    if (!user) return sendProblem(req, reply, { status: 401, code: "unauthorized", detail: "请先登录。" });
    return { pending: await pendingReminderGrants(user.id), templateId: process.env.WECHAT_MP_REMINDER_TEMPLATE_ID?.trim() || null, bound: await wechatBindingOf(user.id) };
  });

  // The mini-program reports template ids the user accepted in wx.requestSubscribeMessage.
  app.post("/api/me/reminders", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const user = await readerOf(req);
    if (!user) return sendProblem(req, reply, { status: 401, code: "unauthorized", detail: "请先登录。" });
    try {
      const added = await recordReminderGrants(user.id, (req.body as { templateIds?: unknown } | null)?.templateIds);
      return { added, pending: await pendingReminderGrants(user.id) };
    } catch (e) {
      return fail(req, reply, e);
    }
  });
}
