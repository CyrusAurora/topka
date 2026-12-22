# Plugins

A plugin adds something to a running Topka: a new kind of source, a provider of free models, a place
operations alerts go, or a route that answers the assistant's chat. Topka's own RSS, web list, JSON
and X readers, its OpenCode, Agnes and OpenRouter providers, and its webhook and Feishu alert
channels are plugins too, written the same way.

Plugins are optional. Without `TOPKA_PLUGINS` Topka is complete and makes no calls beyond the
providers you configured.

Plugins are trusted code. They run in the server's process, can read every environment variable and
can register routes that spend model budget. Only load plugins you control: there is no sandbox, no
signature check and no remote install.

## A first plugin

A plugin depends on one package, `@topka/plugin-sdk`. This one sends operations alerts to a
command-line pager:

<!-- doc-test: typecheck -->
```ts
import { definePlugin, z } from "@topka/plugin-sdk";

export default definePlugin({
  name: "my-pager",
  inject: ["notify"],
  config: z.object({ url: z.url(), quiet: z.boolean().default(false) }),
  apply(ctx, config) {
    ctx.notify.register({
      channel: "pager",
      async send({ text }) {
        if (config.quiet) return "skipped";
        const res = await ctx.fetch(config.url, { method: "POST", body: text, timeoutMs: 10_000 });
        return res.ok ? "sent" : "failed";
      },
    });
    ctx.logger.info("pager ready");
  },
});
```

Load it and give it its settings:

<!-- doc-test: skip a .env excerpt naming a plugin file that does not ship -->
```bash
TOPKA_PLUGINS=./plugins/my-pager.ts
TOPKA_PLUGIN_CONFIG={"my-pager":{"url":"https://pager.example.com/hook"}}
```

When the process starts, the log says `plugin loaded`. Settings that do not pass the schema stop the
process with the reason, for example `plugin "my-pager" failed to load: invalid config ...`.

## What a plugin is

| Field | What it does |
| --- | --- |
| `name` | Unique among loaded plugins. For a published plugin, use its npm package name. |
| `inject` | The services it uses: `sources`, `models`, `notify`, `mcp`. Enforced at runtime: calling a service not listed here throws, and asking for an unknown service stops the load. (Plugins still run in-process with no OS sandbox.) |
| `config` | Optional schema for its settings (the SDK includes zod as `z`; any [Standard Schema](https://standardschema.dev) validator works). Defaults are filled in before `apply` runs. |
| `apply(ctx, config)` | Registers what the plugin adds. May be async. |

Everything `apply` registers through `ctx` is undone when the plugin unloads, and also when `apply`
throws halfway: a plugin either loads completely or leaves nothing behind. For timers, connections
and other resources, use `ctx.effect`:

<!-- doc-test: typecheck -->
```ts
import { definePlugin } from "@topka/plugin-sdk";

export default definePlugin({
  name: "my-heartbeat",
  apply(ctx) {
    ctx.effect(() => {
      const timer = setInterval(() => ctx.logger.info("still here"), 60_000);
      return () => clearInterval(timer);
    });
  },
});
```

`ctx.fetch(url, options)` is an SSRF-guarded HTTP client that refuses loopback, private network, and
cloud-metadata addresses (including after DNS resolution and across redirects) unless
`ALLOW_PRIVATE_NETWORK_FETCH=true`. Use `ctx.fetch` instead of global `fetch()`.

`ctx.logger` writes one JSON line per call, with the plugin's name. Never log keys or tokens.

## What a plugin can register

### A source kind

`ctx.sources.register` adds a kind of source. The admin API (`POST /api/admin/sources`) creates
sources of that kind, and the worker collects them on their schedule once `COLLECT_KINDS` lists the
kind.
Topka checks what `read` returns the way it checks its own readers: URL rules, noise filters, the
first-import limit, daily caps and duplicates all still apply.

<!-- doc-test: typecheck -->
```ts
import { definePlugin } from "@topka/plugin-sdk";

export default definePlugin({
  name: "my-changelog",
  inject: ["sources"],
  apply(ctx) {
    ctx.sources.register({
      kind: "changelog",
      configKeys: ["url"],
      async read(source) {
        const res = await ctx.fetch(source.config.url, { timeoutMs: 30_000 });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const entries = res.json<Array<{ link: string; title: string; date: string }>>();
        return {
          candidates: entries.map((e) => ({ url: e.link, title: e.title, publishedAt: new Date(e.date) })),
          cursor: { lastSeen: entries[0]?.link },
        };
      },
    });
  },
});
```

| Field | What it does |
| --- | --- |
| `kind` | The kind's name: lower case, digits, `-` and `_`. One plugin owns each kind. |
| `read(source, { force, firstImport })` | Reads the listing. Leave it out for a kind whose items arrive another way; such sources are never collected on a schedule. |
| `configKeys` | The keys a source of this kind may set. Unknown keys are rejected with HTTP 400 when creating or updating a source in the admin API, and also fail collection runs. |
| `cursor` (returned) | Saved with the source once the run is stored, and handed back as `source.cursor` next time. A key set to `undefined` is removed. |
| `detail` (returned) | Facts shown with the run in the admin. |
| `validatorKeys` | Cursor keys such as an ETag. Topka drops them when it held items back, so the next run reads everything again. |
| `keepsAllItems` | The kind's own watermark covers every item it read, so a run is never cut at 60 items. |

A source whose kind no loaded plugin reads fails each run with the reason, so it never stops silently.
Candidate URLs returned by `read()` are checked against the same SSRF guard as built-in readers:
loopback, private network, and cloud-metadata URLs are rejected at preview (HTTP 400) and refused
during collection (recorded in `observation_rejections`, never stored in `articles`).

[examples/plugins/changelog-source/](../examples/plugins/changelog-source/) is a complete minimal
source plugin package. To test a source plugin locally end to end (with `DEV_AUTH_ROLE=admin` and
`TOPKA_PLUGINS` set on both API and worker):

<!-- doc-test: skip requires a locally running API and worker with DEV_AUTH_ROLE=admin -->
```bash
# 1. Fetch the admin CSRF token
CSRF=$(curl -fsS -c /tmp/topka.jar http://127.0.0.1:3001/api/admin/me | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).csrfToken)")

# 2. Create a source of your plugin's kind (required: id, name, kind, config)
curl -fsS -b /tmp/topka.jar -X POST http://127.0.0.1:3001/api/admin/sources \
  -H 'content-type: application/json' -H "x-csrf-token: $CSRF" \
  -d '{"id":"my-changelog","name":"My Changelog","kind":"changelog","config":{"url":"https://example.com/changelog.json"}}'

# 3. Preview without storing, or trigger an immediate worker collection run
curl -fsS -b /tmp/topka.jar -X POST http://127.0.0.1:3001/api/admin/sources/my-changelog/preview -H "x-csrf-token: $CSRF"
curl -fsS -b /tmp/topka.jar -X POST http://127.0.0.1:3001/api/admin/sources/my-changelog/fetch -H "x-csrf-token: $CSRF"
```

### A free model provider

`ctx.models.registerProvider` adds a provider to the free background chain. `LLM_PROVIDER_ORDER`
names the providers to use, in order; a provider takes calls once `configured()` returns true.

<!-- doc-test: typecheck -->
```ts
import { definePlugin } from "@topka/plugin-sdk";

export default definePlugin({
  name: "my-local-models",
  inject: ["models"],
  apply(ctx) {
    ctx.models.registerProvider({
      id: "local",
      configured: () => !!process.env.LOCAL_MODELS_URL,
      route: () => ({ provider: "local", service: "local", baseUrl: process.env.LOCAL_MODELS_URL!, apiKey: "none" }),
      candidates: async () => ["qwen3-8b"],
      quotaPattern: /quota exceeded/i,
    });
  },
});
```

Then `LLM_PROVIDER_ORDER=local,opencode`. Only list models that cost nothing: the chain is for free
models, and every call still goes through receipts and budgets.

### An alert channel

`ctx.notify.register` adds a channel that receives every operations alert after the built-in
webhook and Feishu chat (see the first plugin above). `send` returns `"sent"`, `"disabled"` (not set
up), `"skipped"`, `"deduped"` or `"limited"` (held back on purpose), or `"failed"`. An alert counts as
delivered when any channel sent it; a channel that throws counts as failed.

### A chat route

`ctx.models.registerChatRoute` adds a route for **interactive** calls on the `default` model. The
first enabled route that is not benched answers the call. Background work (collection, scoring,
grouping, reports) never uses chat routes. [examples/plugins/openai-compatible-chat-route.ts](../examples/plugins/openai-compatible-chat-route.ts)
is a complete one.

| Field | What it does |
| --- | --- |
| `id` | Stable identifier. Registering the same id again replaces the route. |
| `provider`, `service` | Written to the model receipt. |
| `model()` | Model name, read at call time so an environment change needs no restart. |
| `enabled()` | Read at call time; return `false` to keep the route registered but out of the way. |
| `complete(input)` | One non-streaming completion. Returns `{ text, model?, provider?, usage? }`. |

`input` has `messages` (`role`/`content`), `temperature`, `maxTokens` and `timeoutMs`. Return `text`
even when the provider's response is JSON-wrapped; Topka parses and checks it like any other route.

When the route cannot take the call, throw `ProviderRejectedError(message, status, retryable)` from
the SDK (`retryable`: whether trying again later can succeed; `false` for a spent quota):

| Status | Meaning | Bench |
| --- | --- | --- |
| `402` | Free quota spent | 6 hours |
| `429` | Busy / rate limited | 20 seconds |
| `504` | Timeout | 5 minutes |
| `502` or any other | Transport failure | 5 minutes |

After a rejection Topka benches the route and falls back to the next one. Unusable model output and
an exhausted budget also fall back. Any other error fails the request, so do not wrap programming
errors as rejections.

### An MCP tool or resource

`ctx.mcp.registerTool` and `ctx.mcp.registerResource` expose extra capabilities on `/mcp` (see
[docs/mcp.md](mcp.md)). Every tool declares its `scope` (`read` or `write:projects`) and receives
the authenticated `caller` (`userId`, `tokenId`, `scopes`). Always scope queries to `caller.userId`
and fence any external text before returning it.

## What a plugin cannot change

- Every model call goes through the same receipts and budget limits as Topka's own. A plugin cannot
  bypass `MODEL_CALLS_ENABLED`, the daily reserve or the reader's own key: a signed-in reader's key
  always comes first.
- A reader's daily issue is still cut at 08:00 with at most 3 items, and opening a page never calls a
  model.
- Receipts record the route's `provider` and `service`, so usage stays auditable.

## Loading

`TOPKA_PLUGINS` is a comma-separated list, relative to the process's working directory or absolute.
Each entry is one of:

- **A plugin package**: a directory with a `package.json` that says what to load and which Topka
  versions it works with. Topka checks this before importing anything.

  <!-- doc-test: skip a package.json excerpt for a plugin package that does not ship -->
  ```json
  {
    "name": "topka-plugin-changelog",
    "version": "0.1.0",
    "type": "module",
    "engines": { "topka": "^1.0.3" },
    "topka": { "plugin": { "entry": "src/index.ts", "processes": ["api", "worker"] } },
    "dependencies": { "@topka/plugin-sdk": "file:../topka/packages/plugin-sdk" }
  }
  ```

  `entry` is a path inside the package. `processes` (any of `api`, `worker`, `script`) limits where
  it loads; leave it out to load everywhere. Source plugins are needed by both `api` (to create and
  preview sources) and `worker` (to collect them), so include both or omit `processes`; use
  `["worker"]` only for worker-only plugins such as background alert channels. A package for another
  Topka version is refused with the reason.

  `@topka/plugin-sdk` is currently `private: true` inside the Topka repository and not yet published
  to npm. An external plugin directory on the same machine should depend on it via a local `file:`
  path as shown above (or place the plugin inside the Topka checkout).
- **A module** whose default export is a plugin made with `definePlugin`.
- **A module** with a default function or a `register` function, called once. This is the form
  plugins used before 1.1 and it still works; new plugins should use `definePlugin`.

`TOPKA_PLUGIN_CONFIG` is a JSON object of settings keyed by plugin name. Keep keys and tokens in their
own environment variables and read them in the plugin; settings are for everything else.

The API, the worker and scripts are separate processes; each loads the list on its own. A plugin
that fails to load stops the process with the reason, so a broken plugin is never skipped silently.
A path may be `.ts` (Node.js 24 runs it directly) or a built `.js`.

## Testing

`createKernel` from `@topka/plugin-sdk/kernel` loads a plugin against services you provide, so a
plugin can be tested without a database:

<!-- doc-test: typecheck -->
```ts
import assert from "node:assert/strict";
import { definePlugin } from "@topka/plugin-sdk";
import { createKernel } from "@topka/plugin-sdk/kernel";

const channels: string[] = [];
const kernel = createKernel({
  services: {
    sources: { register: () => () => {} },
    models: { registerProvider: () => () => {}, registerChatRoute: () => () => {} },
    notify: { register: (n) => (channels.push(n.channel), () => void channels.splice(channels.indexOf(n.channel), 1)) },
    mcp: { registerTool: () => () => {}, registerResource: () => () => {} },
  },
});
await kernel.load(definePlugin({ name: "t", inject: ["notify"], apply: (ctx) => void ctx.notify.register({ channel: "x", send: async () => "sent" }) }));
assert.deepEqual(channels, ["x"]);
await kernel.dispose();
assert.deepEqual(channels, []);
```

For in-repo integration tests against Topka itself (`@topka/backend` is private to this repository), `await bootKernel()` from `@topka/backend/kernel` returns the running
kernel with the built-in plugins loaded; load yours with `kernel.load(plugin, config)` and remove it
with `kernel.unload(name)`.
