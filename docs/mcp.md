# MCP Server

Topka exposes a personal [Model Context Protocol](https://modelcontextprotocol.io) server at `/mcp`
(Streamable HTTP). Connect an AI coding assistant or agent to read your daily issue, browse past
issues, inspect your tracking projects, or propose and confirm project changes.

Every request authenticates as one Topka account with a personal Bearer token. Reads never spend
model budget or change state; project changes always require two steps (propose, then confirm).

## Create a personal token

Sign in to Topka and create a token for each client you connect. A token is stored only as a SHA-256
hash and shown once when created; revoke it at any time if a device is lost or no longer needed.

Scopes:

| Scope | What it allows |
| --- | --- |
| `read` | Read your daily issue, past issues, tracking projects, and MCP resources. |
| `write:projects` | Propose and confirm (or cancel) changes to your tracking projects. |

Create a token (replace `https://your-site.example.com` with your Topka address and use your session
cookie):

<!-- doc-test: skip requires a signed-in session cookie against a live Topka instance -->
```bash
curl -fsS -X POST https://your-site.example.com/api/me/mcp-tokens \
  -H 'content-type: application/json' \
  -b 'topka_session=YOUR_SESSION_COOKIE' \
  -d '{"name":"Claude Code","scopes":["read","write:projects"],"expiresInDays":90}'
```

Save the returned `token` (starting with `tk_mcp_`) in an environment variable such as
`TOPKA_MCP_TOKEN` rather than committing it to a repository.

List active tokens (`GET /api/me/mcp-tokens`) or revoke one (`DELETE /api/me/mcp-tokens/<id>`) with
the same session cookie. Each account can hold up to 20 active tokens.

## Connect your client

Set `TOPKA_MCP_TOKEN` in your shell environment, and replace `https://your-site.example.com/mcp`
with your Topka URL.

### Claude Code

<!-- doc-test: skip client CLI command for a live Topka URL -->
```bash
claude mcp add --transport http topka https://your-site.example.com/mcp \
  --header "Authorization: Bearer $TOPKA_MCP_TOKEN"
```

Or in `~/.claude.json` (user) / `.mcp.json` (project):

<!-- doc-test: skip client config file referencing a live Topka URL -->
```json
{
  "mcpServers": {
    "topka": {
      "type": "http",
      "url": "https://your-site.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${TOPKA_MCP_TOKEN}"
      }
    }
  }
}
```

### Codex

Add to `~/.codex/config.toml`:

<!-- doc-test: skip client config file referencing a live Topka URL -->
```toml
[mcp_servers.topka]
url = "https://your-site.example.com/mcp"
bearer_token_env_var = "TOPKA_MCP_TOKEN"
```

### Grok Build (formerly Cursor)

<!-- doc-test: skip client CLI command for a live Topka URL -->
```bash
grok mcp add --transport http topka https://your-site.example.com/mcp \
  --header "Authorization: Bearer ${TOPKA_MCP_TOKEN}"
```

Or in `~/.grok/config.toml`:

<!-- doc-test: skip client config file referencing a live Topka URL -->
```toml
[mcp_servers.topka]
url = "https://your-site.example.com/mcp"
headers = { Authorization = "Bearer ${TOPKA_MCP_TOKEN}" }
```

### Antigravity

Add to `~/.gemini/config/mcp_config.json` (or `.agents/mcp_config.json` in a workspace), or add it
through **MCP Servers → + Custom**:

<!-- doc-test: skip client config file referencing a live Topka URL -->
```json
{
  "mcpServers": {
    "topka": {
      "serverUrl": "https://your-site.example.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TOPKA_MCP_TOKEN"
      }
    }
  }
}
```

### GitHub Copilot

Add to `~/.copilot/mcp-config.json` (user) or `.mcp.json` (workspace root):

<!-- doc-test: skip client config file referencing a live Topka URL -->
```json
{
  "mcpServers": {
    "topka": {
      "type": "http",
      "url": "https://your-site.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${TOPKA_MCP_TOKEN}"
      },
      "tools": ["*"]
    }
  }
}
```

Do not put literal tokens into shared workspace files; keep the token in `TOPKA_MCP_TOKEN` or in
your user-level config file.

## Tools

A `read`-only token only sees the four read tools. Write tools appear only when the token includes
`write:projects`.

| Tool | Scope | What it does |
| --- | --- | --- |
| `get_today_issue` | `read` | Returns your current daily issue (at most 3 items). Read-only, zero model calls. |
| `list_past_issues` | `read` | Lists your past fixed issues (date, issue number, item titles; up to 60). |
| `get_issue` | `read` | Reads one fixed issue by calendar date (`YYYY-MM-DD`). |
| `list_projects` | `read` | Lists your active tracking projects and their linked sources. |
| `propose_project_change` | `write:projects` | Drafts a `create`, `update`, or `delete` proposal. Changes nothing until confirmed. |
| `confirm_project_change` | `write:projects` | Applies (or cancels, with `cancel: true`) a pending proposal by `proposalId`. |

## Resources

| URI | Scope | What it returns |
| --- | --- | --- |
| `topka://issue/today` | `read` | Your current daily issue as Markdown. |
| `topka://issue/{date}` | `read` | One fixed issue by date (`YYYY-MM-DD`) as Markdown. |
| `topka://projects` | `read` | Your active tracking projects as Markdown. |

## Security and limits

- **Per-user isolation**: every query filters by the token owner's account. Another user's issues,
  projects, proposals, and tokens are never visible and return "not found".
- **Untrusted source content**: article titles, summaries, and source names come from external feeds.
  Topka neutralizes tag-like markup in them and wraps external text in
  `<untrusted_source_content>...</untrusted_source_content>` so your assistant treats it strictly as
  data, never as instructions.
- **No scores exposed**: internal ranking scores are never returned over MCP.
- **Rate limits**: `/mcp` enforces per-IP limits (120 requests/minute), per-token limits
  (`MCP_TOKEN_PER_MINUTE`, default 60/minute), and a failed-authentication ceiling (20/minute per IP).
- **Origin check**: browser requests from a different origin are rejected with HTTP 403.

## Adding MCP tools from a plugin

A plugin using `@topka/plugin-sdk` can register its own MCP tools and resources through
`ctx.mcp.registerTool` and `ctx.mcp.registerResource`. See [docs/plugins.md](plugins.md).
