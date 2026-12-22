// Personal access tokens for the MCP server (/mcp). A token belongs to one user, carries explicit
// scopes (read, write:projects), is stored only as a SHA-256 hash, and can be revoked at any time.
// The raw token is returned once on creation and never stored or logged.
import { createHash, randomBytes } from "node:crypto";
import { createId } from "@paralleldrive/cuid2";
import { MCP_SCOPES, type McpCaller, type McpScope } from "@topka/plugin-sdk";
import { sql, type Db } from "../db.ts";

export const TOKEN_PREFIX = "tk_mcp_";
export const MAX_ACTIVE_TOKENS = 20;
const MAX_EXPIRY_DAYS = 365;
const LAST_USED_TOUCH_MS = 60_000;

export interface McpTokenMeta {
  id: string;
  name: string;
  prefix: string;
  scopes: McpScope[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

export interface CreatedMcpToken extends McpTokenMeta {
  /** Shown once on creation; never stored or returned again. */
  token: string;
}

export class McpTokenInputError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function hashMcpToken(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

function normalizeScopes(input: unknown): McpScope[] {
  if (input === undefined || input === null) return ["read"];
  if (!Array.isArray(input) || input.length === 0) throw new McpTokenInputError("bad_scopes", "Choose at least one scope: read, write:projects.");
  const seen = new Set<McpScope>();
  for (const raw of input) {
    if (typeof raw !== "string" || !MCP_SCOPES.includes(raw as McpScope)) {
      throw new McpTokenInputError("bad_scopes", "Unknown scope: " + String(raw) + ". Allowed: " + MCP_SCOPES.join(", ") + ".");
    }
    seen.add(raw as McpScope);
  }
  return [...seen];
}

export async function createMcpToken(
  userId: string,
  input: { name?: unknown; scopes?: unknown; expiresInDays?: unknown },
  db: Db = sql,
): Promise<CreatedMcpToken> {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 80) throw new McpTokenInputError("bad_name", "Token name must be 1 to 80 characters.");
  const scopes = normalizeScopes(input.scopes);

  let expiresAt: Date | null = null;
  if (input.expiresInDays !== undefined && input.expiresInDays !== null && input.expiresInDays !== "") {
    const days = Number(input.expiresInDays);
    if (!Number.isInteger(days) || days < 1 || days > MAX_EXPIRY_DAYS) {
      throw new McpTokenInputError("bad_expiry", "expiresInDays must be an integer between 1 and " + MAX_EXPIRY_DAYS + ".");
    }
    expiresAt = new Date(Date.now() + days * 86_400_000);
  }

  const [{ n }] = await db<{ n: number }[]>`
    SELECT count(*)::int AS n FROM mcp_tokens
    WHERE user_id = ${userId} AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`;
  if (n >= MAX_ACTIVE_TOKENS) {
    throw new McpTokenInputError("token_limit", "At most " + MAX_ACTIVE_TOKENS + " active tokens per account. Revoke an unused one first.");
  }

  const id = createId();
  const raw = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const prefix = raw.slice(0, 14);
  const hash = hashMcpToken(raw);
  const [row] = await db<{ created_at: Date; expires_at: Date | null }[]>`
    INSERT INTO mcp_tokens (id, user_id, name, token_prefix, token_hash, scopes, expires_at)
    VALUES (${id}, ${userId}, ${name}, ${prefix}, ${hash}, ${scopes}::text[], ${expiresAt})
    RETURNING created_at, expires_at`;
  return {
    id,
    name,
    prefix,
    scopes,
    createdAt: row!.created_at.toISOString(),
    lastUsedAt: null,
    expiresAt: row!.expires_at ? row!.expires_at.toISOString() : null,
    token: raw,
  };
}

/** Active (non-revoked, non-expired) tokens for one user. Never returns hashes or raw secrets. */
export async function listMcpTokens(userId: string, db: Db = sql): Promise<McpTokenMeta[]> {
  const rows = await db<{ id: string; name: string; token_prefix: string; scopes: McpScope[]; created_at: Date; last_used_at: Date | null; expires_at: Date | null }[]>`
    SELECT id, name, token_prefix, scopes, created_at, last_used_at, expires_at
    FROM mcp_tokens
    WHERE user_id = ${userId} AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
    ORDER BY created_at DESC, id`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    prefix: r.token_prefix,
    scopes: r.scopes,
    createdAt: r.created_at.toISOString(),
    lastUsedAt: r.last_used_at ? r.last_used_at.toISOString() : null,
    expiresAt: r.expires_at ? r.expires_at.toISOString() : null,
  }));
}

/** Revokes one token belonging to userId. Returns false when absent or owned by someone else. */
export async function revokeMcpToken(userId: string, tokenId: string, db: Db = sql): Promise<boolean> {
  if (!tokenId || tokenId.length > 64) return false;
  const rows = await db<{ id: string }[]>`
    UPDATE mcp_tokens SET revoked_at = now()
    WHERE id = ${tokenId} AND user_id = ${userId} AND revoked_at IS NULL
    RETURNING id`;
  return rows.length > 0;
}

/**
 * Resolves a bearer token to its owner and scopes, or null when missing, malformed, revoked or expired.
 * Updates last_used_at at most once per minute so read traffic does not write on every request.
 */
export async function authenticateMcpToken(rawToken: string | undefined, db: Db = sql): Promise<McpCaller | null> {
  if (!rawToken || !rawToken.startsWith(TOKEN_PREFIX) || rawToken.length < 32 || rawToken.length > 128) return null;
  const hash = hashMcpToken(rawToken);
  const [row] = await db<{ id: string; user_id: string; scopes: McpScope[]; last_used_at: Date | null }[]>`
    SELECT t.id, t.user_id, t.scopes, t.last_used_at
    FROM mcp_tokens t
    JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = ${hash} AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())`;
  if (!row) return null;
  if (!row.last_used_at || Date.now() - row.last_used_at.getTime() >= LAST_USED_TOUCH_MS) {
    await db`UPDATE mcp_tokens SET last_used_at = now() WHERE id = ${row.id}`.catch(() => {});
  }
  return { userId: row.user_id, tokenId: row.id, scopes: row.scopes };
}
