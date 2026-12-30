# Changelog

All notable changes to this project are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [1.1.1] - 2026-12-30

- **Hostile pages fail their own item, not the worker.** External HTML now enters through one
  bounded parser door: unpaired surrogates are replaced before parsing (two low surrogates crash
  parse5 before 8.1.1, GHSA-wp8c-jm64-5g84, and feed JSON can carry them), and documents over
  8 MB of markup or nested past 512 levels are refused before the recursive parser sees them.
  A listing that deep fails that source's fetch; an article body that deep keeps its words as
  plain text. parse5 is overridden to 8.1.1. The domutils and css-what advisories stay open
  until cheerio releases on their fixed majors (domutils 4 removed `isTag`, which cheerio-select
  calls); the depth and size bounds above are what keeps those paths unreachable from a page.

## [1.1.0] - 2026-12-30

Plugins get one package to build on, and Topka's own sources, model providers and alert channels are
now plugins written the same way. Nothing changes for readers or for an existing deployment.

- **`@topka/plugin-sdk`**: `definePlugin` with a name, the services it uses, a settings schema and
  `apply`. A plugin can add a source kind, a free model provider, an alert channel or a chat route.
  Settings that do not pass the schema, or an `apply` that throws, stop startup with the reason, and
  nothing the plugin registered stays behind. See [docs/plugins.md](docs/plugins.md).
- **Plugin packages**: `TOPKA_PLUGINS` also takes a package directory whose `package.json` names
  the entry, the Topka versions it works with (`engines.topka`) and the processes it runs in. A
  package for another Topka version is refused before any of its code runs. `TOPKA_PLUGIN_CONFIG`
  passes settings by plugin name. Plugins written for 1.0 load as before.
- **Built-in plugins**: the RSS, web list, JSON, X, WeChat and external-report source kinds, the
  OpenCode, Agnes and OpenRouter providers, and the webhook and Feishu alert channels load through
  the same kernel. Receipts, budgets, the 08:00 issue of at most 3 items and pages that never call a
  model stay in the core.
- **Sources of a plugin's kind**: the admin API creates them and the worker collects them once
  `COLLECT_KINDS` lists the kind. The database no longer lists the allowed kinds (migration 0068).
- **Personal MCP server (`/mcp`)**: stateless Streamable HTTP server built on
  `@modelcontextprotocol/server`, authenticated with per-user Bearer tokens (`/api/me/mcp-tokens`,
  SHA-256 hashed at rest, scoped to `read` / `write:projects`, revocable, rate-limited; migration
  0069). Ships built-in tools (`get_today_issue`, `list_past_issues`, `get_issue`,
  `list_projects`, `propose_project_change`, `confirm_project_change`) and resources
  (`topka://issue/today`, `topka://issue/{date}`, `topka://projects`) loaded as a built-in plugin.
  Reads spend zero model budget and fence untrusted source content. See [docs/mcp.md](docs/mcp.md).
- **Plugin hardening and example package**: `ctx.fetch` provides SSRF-guarded HTTP for plugins;
  source plugin `read()` output is validated at runtime and candidate URLs are checked with
  `assertPublicUrl` at both preview and ingest; `inject` declarations are enforced at runtime; and
  `examples/plugins/changelog-source/` adds a minimal source plugin package example.
- **Installing third-party plugins**: `npm run plugin -- inspect` checks a plugin from npm or git
  (manifest and `engines.topka`) and prints a single-use plan that expires after 15 minutes;
  `install` then installs exactly that plan, and `list`, `enable`, `disable` and `remove` manage
  installed plugins. The admin API (`/api/admin/plugins…`) offers the same flow. Installs use
  `npm --ignore-scripts` into `<TOPKA_DATA_DIR>/plugins`; a git source is pinned to the inspected
  commit and must be https. See [docs/plugins.md](docs/plugins.md).
- **Email and Telegram alert plugins**: `examples/plugins/email-notify/` (SMTP, with TLS, STARTTLS
  or localhost-only plain) and `examples/plugins/telegram-notify/` (a Telegram bot chat) are example
  packages that receive operations alerts, including the daily system report.
- **Static plugin index**: `plugins/index.json` lists example plugins by name, description and
  source; `npm run plugin:index-check` validates it against this Topka version.
- **`@topka/client-core`**: a framework-agnostic reader client (no DOM, no React) over an injected
  HTTP adapter and token store — typed 今日 / 往期 / 单期 / 项目 / 对话 calls, bearer auth, `ApiError`
  from problem+json, and score-free view models. No runtime dependencies.
- **WeChat mini-program client (`apps/miniapp/`)**: a Taro 4 + React editorial client matching
  the README mobile screenshots — top 今日 / 对话 switch, inline item expansion with copy-original-link
  and 提醒我 subscribe-message footer, 往期, 单期, project chat with 确认/取消 proposal cards, the
  我的项目 sheet, and zh-CN / en copy. Isolated install outside the root workspaces; publish it under
  your own mini-program
  account. A signed-in reader generates the 8-character bind code on the web Settings page (shown
  only when WeChat login is enabled), valid 10 minutes, and enters it in the mini-program; the
  `examples/plugins/wechat-subscribe-notify` plugin sends the morning reminder from the worker.
  See [docs/miniapp.md](docs/miniapp.md).

- **Container images**: newer builds of the Node, PostgreSQL, Ollama and RSSHub images, pinned by
  digest.
- **Plugin installation**: creating the installed plugins' root `package.json` no longer risks
  overwriting a file created at the same time.

## [1.0.3] - 2026-12-05

Up-to-date images and dependencies, and an English site that stays English for every new reader.

- **Updates**: the container images (PostgreSQL, Caddy, Ollama, RSSHub and the Node base image) are
  newer and pinned by digest, and the npm dependencies are updated.
- **Docs and reader copy**: the English README and tutorial show English screenshots, and the empty
  Today page's second button says "New project".
- **Reader copy**: the tracking card no longer repeats the confirm hint, the feedback button says
  "Back to Today", and long project names in the Today header wrap to two lines instead of being cut
  off.
- **English sites**: new accounts start in the site's language, the operator scripts print in it, and
  a history item deferred by `HISTORY_ANALYSIS` says so instead of reporting an exhausted model budget.

## [1.0.2] - 2026-12-05

Safer defaults for a public site, and an English install that reads as English from the first page.

- **Sign-up**: with no `REGISTRATION_MODE` set, a site behind a public https address (`SITE_URL` or
  `SITE_DOMAIN`) asks for an invite code; on localhost sign-up stays open. Setting `open` or `invite`
  still decides it.
- **Feedback screenshots**: at most `FEEDBACK_SCREENSHOTS_PER_DAY` (default 100) are stored per day,
  and daily retention deletes them after 30 days. Text-only feedback is never capped, and the feedback
  endpoint has its own rate limit.
- **Browser security headers**: every page and asset answers with `X-Frame-Options`, a
  `frame-ancestors` policy, `nosniff`, a referrer policy and a permissions policy; HSTS is added when
  the site address is https.
- **English install**: the English quick start passes `--locale en`, so the setup output, the demo
  account, the sample issues and the demo chat are English. The Atom feed follows the reader's
  language.
- **Demo chat and sample issues**: the demo model answers like a person would, in both languages, and
  every sample title says what its card says.
- **No-Docker docs** start the API and the worker with `NODE_ENV=production`.
- **Removed**: four database tables nothing in the product used (migration `0067`; earlier
  migrations are unchanged).

## [1.0.1] - 2026-12-04

Fixes from a fresh install by someone new to Topka.

- **First start**: `init-env` checks the ports. A taken 3000 (or API 3001 without Docker) moves to a
  free one and prints the address; a taken `--port` stops with an error. It also writes the demo
  account's password to `.env` as `DEMO_PASSWORD`, so it survives a restart.
- **Docs**: the troubleshooting tables quote both wordings of the "port in use" error and the
  `Cannot find module` error of `docker run` (with the plain Node fallback). "Running without Docker"
  covers `API_PORT`, `API_BASE_URL` and the demo seed. The health check's first answer, the size of a
  new source's first import, the restore command and the source counts now match what you see.
  `LOCAL_ROUTER_URL`, which nothing read, is gone; `*.sql.gz` backups are git-ignored.
- **Setup log**: one line, how many sources are in the database and how many are switched on.
- **Sources**: the InfoQ China feed moved to `https://www.infoq.cn/feed.xml`.
- **Wizard**: the summary step counts the sources you picked against the pack, no longer repeats the
  pack summary under the purpose, and speaks plainly instead of "here is what I understood".
- **Reader pages**: no environment variable names; a project without a model says it has no cards yet
  rather than "no important change"; Archive shows whole titles; Settings has the dark/light switch,
  which phones had nowhere else; a key's field is called "Name"; on phones Chat scrolls to new
  questions so their options are not under the input bar.
- **Online demo**: it ships its own sample issues, a week on embodied AI in Chinese and in English,
  with the newest one always today's. English visitors read English cards, About opens, and the links
  in the top line are easier to tap.
- English card titles keep the space after a colon or comma.

## [1.0.0] - 2026-11-25

The first release of Topka: a self-hosted daily brief. Tell it what to watch; every morning at 8 it
picks up to three items from your own sources, each linked to the original.

- **Your own daily issue**: one issue a day per reader, finalised at 08:00 in the reader's time zone.
  When nothing clears the bar, the issue is shorter or empty, never padded. Every issue stays in
  Archive.
- **Projects**: describe what you want to follow in Chat, or pick a pack (AI models, embodied AI and
  robotics, open source and developers, semiconductors and compute) in the wizard, then choose the
  sources to watch.
- **Your sources**: RSS, web list pages, JSON feeds, X searches and page watch for pages without a
  feed. Corrections and withdrawals are kept: when a source changes or removes an article, you see the
  earlier version and the change.
- **Leads from outside your sources**: paste a link, or let directory feeds turn up leads; a lead
  becomes an update only when one of your sources publishes the same link.
- **Bring your own key**: any OpenAI-compatible model, a free OpenRouter model or local Ollama. A
  reader can add their own key when the operator allows it; budgets and a receipt ledger cap what
  model calls cost.
- **Starts without a key**: `docker compose up` with demo data and a demo model for Chat. Try it
  online first at <https://cyrusaurora.github.io/topka/>.
- **Chinese and English**: the whole interface, including admin, in both languages.
- **Admin**: sources, content, runs, selection benchmark and settings; alerts to a webhook when
  collection fails or a budget trips.
- **Adapt it to another industry** by editing one folder, `industry/` (docs/customize.md).
- **Signed releases**: release files and the image carry SLSA Build L3 provenance, GitHub
  attestations and SBOMs (docs/release.md).

[Unreleased]: https://github.com/CyrusAurora/topka/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/CyrusAurora/topka/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/CyrusAurora/topka/compare/v1.0.3...v1.1.0
[1.0.3]: https://github.com/CyrusAurora/topka/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/CyrusAurora/topka/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/CyrusAurora/topka/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/CyrusAurora/topka/releases/tag/v1.0.0
