# Documentation

The tutorial and the README are in Chinese and English; everything else is in English.

## Use Topka

- [Tutorial](tutorial.en.md) ([简体中文](tutorial.md)): from a fresh clone to cards on screen in about 30 minutes, no API key.
- [Online demo](online-demo.md): what the demo at cyrusaurora.github.io/topka shows and how it is built.
- [Self-hosting](self-hosting.md): Docker Compose, models and BYOK, HTTPS, upgrades, backups, troubleshooting.
- [Configuration](configuration.md): every setting.
- [Sources](sources.md): the six source kinds, filters, caps, the push endpoint.
- [Adapt it to another industry](customize.md): the `industry/` pack, step by step.
- [Selection](selection.md): the editorial rubric and how to recalibrate it.
- [Alerts](alerts.md): the webhook that tells you when collection or the budget breaks.
- [Plugins](plugins.md): add source kinds, free model providers, alert channels, chat routes or MCP tools with `@topka/plugin-sdk`.
- [MCP server](mcp.md): connect Claude Code, Codex, Grok Build, Antigravity or Copilot with a personal token.
- [WeChat mini-program](miniapp.md): build and publish your own mini-program client (`apps/miniapp/`) on `@topka/client-core`.

## How it works

- [Architecture](architecture.md): data flow, processes, directory map.
- [Observation ledger](ledger.md): how items are recorded, corrected and withdrawn, and when an issue can be confirmed.
- [Discovery](discovery.md): leads from outside your fixed sources and when they count.
- [Quality evals](quality.md): eight quality checks and their thresholds; latest numbers in [quality/report.md](quality/report.md).

## Maintain and contribute

- [Contributing](../CONTRIBUTING.md) · [Security policy](../SECURITY.md) · [Threat model](threat-model.md)
- [Operations](operations.md): staging, rollback and restore drills.
- [Release checklist](release.md): versions, SBOM, tags, SLSA provenance.
- [Doc code blocks](doc-blocks.md) · [Secret scan](ci-secret-scan.md)
- [Governance](../GOVERNANCE.md) · [Maintainers](../MAINTAINERS.md) · [Support](../SUPPORT.md) · [Trademark](../TRADEMARK.md) · [Decision records](decisions/README.md)
