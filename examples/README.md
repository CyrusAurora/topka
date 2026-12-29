# Examples

| Path | What it shows |
|---|---|
| `plugins/changelog-source/` | A minimal source plugin package (with `package.json` manifest and `ctx.fetch`) that reads a JSON changelog endpoint. See [docs/plugins.md](../docs/plugins.md). |
| `plugins/telegram-notify/` | A Telegram alert channel plugin package that sends operations alerts, including the daily system report. See [docs/plugins.md](../docs/plugins.md). |
| `plugins/email-notify/` | An email alert channel plugin package that sends operations alerts by SMTP, including the daily system report. See [docs/plugins.md](../docs/plugins.md). |
| `plugins/openai-compatible-chat-route.ts` | A plugin made with `@topka/plugin-sdk` (loaded via `TOPKA_PLUGINS`) that answers the assistant's interactive chat from any OpenAI-compatible endpoint, falling back to the configured chain when it refuses. See [docs/plugins.md](../docs/plugins.md). |

For a different industry (sources, topics, prompts, branding), start from [`industry/`](../industry/README.md)
and [docs/customize.md](../docs/customize.md).
