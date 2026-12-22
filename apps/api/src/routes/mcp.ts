// Personal MCP endpoint (/mcp, Streamable HTTP) and session-authenticated token management
// (/api/me/mcp-tokens). Every /mcp request authenticates with a personal Bearer token (SHA-256 hashed
// at rest, per-user, scoped, revocable, rate-limited). The old unauthenticated /api/mcp stays 410 Gone.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { parseCookies } from "@topka/backend/admin/auth";
import { resolveSession, SESSION_COOKIE } from "@topka/backend/accounts/session";
import {
  authenticateMcpToken,
  createMcpToken,
  listMcpTokens,
  McpTokenInputError,
  revokeMcpToken,
} from "@topka/backend/accounts/mcp-tokens";
import { config } from "@topka/backend/config";
import { bootKernel } from "@topka/backend/kernel";
import { handleMcpRequest } from "@topka/backend/mcp/server";
import { LIMITS } from "../http/rate-limit.ts";
import { sendProblem } from "../http/respond.ts";

const WINDOW_MS = 60_000;
const AUTH_FAIL_PER_MINUTE = 20;
const TOKEN_REQ_PER_MINUTE = 60;

const authFailWindows = new Map<string, number[]>();
const tokenWindows = new Map<string, number[]>();

function checkWindow(map: Map<string, number[]>, key: string, limit: number, now = Date.now()): { ok: true } | { ok: false; retryAfter: number } {
  if (map.size > 5000) map.clear();
  const kept = (map.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (kept.length >= limit) {
    const oldest = kept[0]!;
    return { ok: false, retryAfter: Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000)) };
  }
  kept.push(now);
  map.set(key, kept);
  return { ok: true };
}

function authFailLimited(ip: string, now = Date.now()): number | null {
  const kept = (authFailWindows.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (kept.length < AUTH_FAIL_PER_MINUTE) return null;
  return Math.max(1, Math.ceil((kept[0]! + WINDOW_MS - now) / 1000));
}

function recordAuthFail(ip: string, now = Date.now()): void {
  if (authFailWindows.size > 5000) authFailWindows.clear();
  const kept = (authFailWindows.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  kept.push(now);
  authFailWindows.set(ip, kept);
}

/** Test hook: clear in-memory MCP rate-limit windows. */
export function resetMcpLimits(): void {
  authFailWindows.clear();
  tokenWindows.clear();
}

async function sessionOf(req: FastifyRequest) {
  return resolveSession(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
}

function bearerToken(req: FastifyRequest): string | undefined {
  const raw = req.headers.authorization;
  if (typeof raw !== "string") return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(raw.trim());
  return match?.[1];
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * MCP Streamable HTTP Origin check: CLI/desktop clients send no Origin header; if a browser sends one,
 * only the site's own origin (or loopback when serving on loopback) is accepted to stop DNS rebinding.
 */
function originAllowed(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  try {
    if (parsed.origin === new URL(config.siteUrl).origin) return true;
  } catch {
    // ignore malformed SITE_URL
  }
  let reqHost = "";
  if (hostHeader) {
    try {
      reqHost = new URL("http://" + hostHeader).hostname.toLowerCase();
    } catch {
      return false;
    }
  }
  return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) && LOOPBACK_HOSTS.has(reqHost);
}

function toWebRequest(req: FastifyRequest): Request {
  const host = req.headers.host || "127.0.0.1";
  const url = new URL(req.raw.url || "/mcp", "http://" + host);
  const headers = new Headers();
  for (const name of ["accept", "content-type", "mcp-protocol-version", "mcp-session-id", "last-event-id"]) {
    const val = req.headers[name];
    if (typeof val === "string") headers.set(name, val);
  }
  const method = req.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const body = hasBody && req.body !== undefined ? (typeof req.body === "string" ? req.body : JSON.stringify(req.body)) : undefined;
  return new Request(url, { method, headers, ...(body !== undefined ? { body } : {}) });
}

async function handleMcp(req: FastifyRequest, reply: FastifyReply) {
  reply.header("Cache-Control", "no-store");

  if (!originAllowed(typeof req.headers.origin === "string" ? req.headers.origin : undefined, req.headers.host)) {
    return sendProblem(req, reply, { status: 403, code: "forbidden_origin", detail: "Origin is not allowed for /mcp." });
  }

  const failRetry = authFailLimited(req.ip);
  if (failRetry !== null) {
    return sendProblem(req, reply, { status: 429, code: "rate_limited", detail: "Too many failed authentication attempts.", retryAfter: failRetry });
  }

  const caller = await authenticateMcpToken(bearerToken(req));
  if (!caller) {
    recordAuthFail(req.ip);
    reply.header("WWW-Authenticate", 'Bearer realm="topka-mcp"');
    return sendProblem(req, reply, { status: 401, code: "unauthorized", detail: "Valid Bearer token required." });
  }

  const cap = Number(process.env.MCP_TOKEN_PER_MINUTE ?? TOKEN_REQ_PER_MINUTE);
  if (Number.isFinite(cap) && cap > 0) {
    const gate = checkWindow(tokenWindows, caller.tokenId, cap);
    if (!gate.ok) {
      return sendProblem(req, reply, { status: 429, code: "rate_limited", detail: "Token rate limit exceeded.", retryAfter: gate.retryAfter });
    }
  }

  await bootKernel();
  const response = await handleMcpRequest(toWebRequest(req), caller);
  reply.code(response.status);
  response.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === "transfer-encoding" || lower === "content-length" || lower === "connection") return;
    reply.header(key, value);
  });
  reply.header("Cache-Control", "no-store");
  const text = await response.text();
  return reply.send(text);
}

export function registerMcp(app: FastifyInstance) {
  // --- Personal token management (session-authenticated) ---------------------------------------
  app.get("/api/me/mcp-tokens", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const user = await sessionOf(req);
    if (!user) return sendProblem(req, reply, { status: 401, code: "unauthorized", detail: "请先登录。" });
    return { tokens: await listMcpTokens(user.id) };
  });

  app.post("/api/me/mcp-tokens", { config: { rateLimit: LIMITS.secret } }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const user = await sessionOf(req);
    if (!user) return sendProblem(req, reply, { status: 401, code: "unauthorized", detail: "请先登录。" });
    const b = (req.body ?? {}) as Record<string, unknown>;
    try {
      const created = await createMcpToken(user.id, { name: b.name, scopes: b.scopes, expiresInDays: b.expiresInDays });
      return reply.code(201).send(created);
    } catch (error) {
      if (error instanceof McpTokenInputError) {
        return sendProblem(req, reply, { status: error.code === "token_limit" ? 409 : 400, code: error.code, detail: error.message });
      }
      throw error;
    }
  });

  app.delete("/api/me/mcp-tokens/:id", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const user = await sessionOf(req);
    if (!user) return sendProblem(req, reply, { status: 401, code: "unauthorized", detail: "请先登录。" });
    const id = String((req.params as { id?: string }).id ?? "");
    const revoked = await revokeMcpToken(user.id, id);
    if (!revoked) return sendProblem(req, reply, { status: 404, code: "not_found", detail: "Token not found." });
    return { ok: true };
  });

  // --- Streamable HTTP MCP endpoint (/mcp) -----------------------------------------------------
  for (const method of ["POST", "GET", "DELETE"] as const) {
    app.route({
      method,
      url: "/mcp",
      config: { rateLimit: LIMITS.mcp },
      handler: handleMcp,
    });
  }
}
