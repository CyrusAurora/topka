-- Personal access tokens for the MCP server (/mcp). Each token belongs to one user, carries
-- explicit scopes (read, write:projects), is stored only as a SHA-256 hash, and can be revoked at
-- any time. The raw token is shown once on creation and never stored.
CREATE TABLE mcp_tokens (
  id           text PRIMARY KEY,
  user_id      text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  token_prefix text NOT NULL,
  token_hash   text NOT NULL UNIQUE,
  scopes       text[] NOT NULL CHECK (cardinality(scopes) >= 1 AND scopes <@ ARRAY['read', 'write:projects']::text[]),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  expires_at   timestamptz,
  revoked_at   timestamptz
);

CREATE INDEX mcp_tokens_user_idx ON mcp_tokens (user_id, created_at DESC) WHERE revoked_at IS NULL;
