// The core's plugin kernel: the built-in sources, model providers and alert channels are plugins, and
// TOPKA_PLUGINS adds more in any of its three forms. A plugin's source kind is collected and previewed
// like a built-in one; its provider joins the free chain; its channel gets operations alerts.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createKernel } from "@topka/plugin-sdk/kernel";
import { checkManifest } from "@topka/plugin-sdk/manifest";
import { formatFetchError } from "../packages/backend/src/sources/validate-read.ts";
import { config } from "@topka/backend/config";
import { definePlugin, type NotifyResult } from "@topka/plugin-sdk";
import { createSource, previewSource } from "@topka/backend/admin/sources";
import { closeDb, sql } from "@topka/backend/db";
import { stopBoss } from "@topka/backend/jobs/queue";
import { bootKernel } from "@topka/backend/kernel";
import { sendAlert } from "@topka/backend/notify/alert";
import { mcpResources, mcpTools, registerMcpResource, registerMcpTool } from "@topka/backend/mcp/registry";
import { notifiers, registerNotifier } from "@topka/backend/notify/channels";
import { loadPluginList, loadPlugins, topkaVersion } from "@topka/backend/plugins";
import { interactiveChatRoutes } from "@topka/backend/providers/chat-routes";
import { candidateModels, chainOn, classifyRejection, providerOrder, routeFor } from "@topka/backend/providers/free-chain";
import { modelProviders, registerModelProvider } from "@topka/backend/providers/model-providers";
import { collectSource } from "@topka/backend/sources/collect";
import { registerSourceKind, sourceKinds } from "@topka/backend/sources/kinds";

const T = tag();
const K = T.toLowerCase().replace(/[^a-z0-9_-]/g, "-"); // source kinds are lower-case names
const kernel = await bootKernel();
const dir = await mkdtemp(join(tmpdir(), "topka-plugins-"));
const sourceIds: string[] = [];

after(async () => {
  await rm(dir, { recursive: true, force: true });
  if (sourceIds.length) {
    await sql`DELETE FROM articles WHERE source_id IN ${sql(sourceIds)}`;
    await sql`DELETE FROM fetch_runs WHERE source_id IN ${sql(sourceIds)}`;
    await sql`DELETE FROM sources WHERE id IN ${sql(sourceIds)}`;
  }
  await stopBoss();
  await closeDb();
});

/** Captures the JSON log lines fn prints. */
async function logsOf(fn: () => Promise<unknown>): Promise<Array<Record<string, unknown>>> {
  const lines: string[] = [];
  const original = console.log;
  console.log = (line: unknown) => void lines.push(String(line));
  try {
    await fn();
  } finally {
    console.log = original;
  }
  return lines.map((l) => JSON.parse(l) as Record<string, unknown>);
}

test("the built-in sources, providers and channels load as plugins, once per process", async () => {
  assert.equal(await bootKernel(), kernel, "booting again returns the same kernel");
  assert.deepEqual(kernel.list().map((p) => p.name), [
    "topka-source-rss", "topka-source-web-list", "topka-source-json-list", "topka-source-x", "topka-source-mp-account", "topka-source-external",
    "topka-provider-opencode", "topka-provider-agnes", "topka-provider-openrouter",
    "topka-notify-webhook", "topka-notify-feishu",
    "topka-mcp",
  ]);
  assert.ok(kernel.list().every((p) => p.state === "active" && p.origin === "builtin"));
  assert.deepEqual(sourceKinds(), ["rss", "web_list", "json_list", "x_search", "mp_account", "external"]);
  assert.deepEqual(modelProviders().map((p) => p.id), ["opencode", "agnes", "openrouter"]);
  assert.deepEqual(notifiers().map((n) => n.channel), ["webhook", "feishu"]);
  assert.deepEqual(mcpTools().map((t) => t.name), ["get_today_issue", "list_past_issues", "get_issue", "list_projects", "propose_project_change", "confirm_project_change"]);
  assert.deepEqual(mcpResources().map((r) => r.name), ["today-issue", "issue-by-date", "projects"]);
  assert.match(topkaVersion(), /^\d+\.\d+\.\d+/);
});

test("a registry refuses a second owner and malformed entries", () => {
  assert.throws(() => registerSourceKind({ kind: "rss" }), /source kind "rss" is already registered/);
  assert.throws(() => registerSourceKind({ kind: "" }), /needs a kind name/);
  assert.throws(() => registerModelProvider({ id: "agnes", configured: () => false, route: () => null, candidates: async () => [] }), /model provider "agnes" is already registered/);
  assert.throws(() => registerModelProvider({ id: "" } as never), /needs an id/);
  assert.throws(() => registerNotifier({ channel: "feishu", send: async () => "sent" }), /notify channel "feishu" is already registered/);
  assert.throws(() => registerNotifier({ channel: "" } as never), /needs a channel name/);
  assert.throws(() => registerMcpTool({ name: "get_today_issue", title: "x", description: "x", scope: "read", run: async () => ({ text: "" }) }), /already registered/);
  assert.throws(() => registerMcpTool({ name: "Bad-Name", title: "x", description: "x", scope: "read", run: async () => ({ text: "" }) }), /lower case/);
  assert.throws(() => registerMcpTool({ name: "bad_scope", title: "x", description: "x", scope: "admin" as never, run: async () => ({ text: "" }) }), /unknown scope/);
  assert.throws(() => registerMcpTool({ name: "no_run", title: "x", description: "x", scope: "read" } as never), /needs a run function/);
  assert.throws(() => registerMcpResource({ name: "today-issue", title: "x", description: "x", uri: "topka://other", scope: "read", read: async () => null }), /already registered/);
  assert.throws(() => registerMcpResource({ name: "", title: "x", description: "x", uri: "topka://x", scope: "read", read: async () => null }), /needs a name/);
  assert.throws(() => registerMcpResource({ name: "bad-uri", title: "x", description: "x", uri: "not-a-uri", scope: "read", read: async () => null }), /needs a URI/);
  assert.throws(() => registerMcpResource({ name: "bad-res-scope", title: "x", description: "x", uri: "topka://x", scope: "admin" as never, read: async () => null }), /unknown scope/);
  assert.throws(() => registerMcpResource({ name: "no-read", title: "x", description: "x", uri: "topka://x", scope: "read" } as never), /needs a read function/);
  // A disposer only removes its own registration, and only once.
  const undo = registerSourceKind({ kind: "tmp-" + T });
  undo();
  undo();
  assert.equal(sourceKinds().includes("tmp-" + T), false);
});

test("a plugin's source kind is collected, cursored and previewed like a built-in one", async () => {
  const reads: Array<{ force?: boolean; firstImport: boolean }> = [];
  const plugin = definePlugin({
    name: "test-source-" + T,
    inject: ["sources"],
    apply(ctx) {
      ctx.sources.register({
        kind: "test-list-" + K,
        configKeys: ["topic"],
        validatorKeys: ["etag"],
        async read(source, options) {
          reads.push(options);
          return {
            candidates: [1, 2, 3].map((n) => ({ url: "https://example.com/" + T + "/" + n, title: "Plugin item " + n + " " + T, publishedAt: new Date() })),
            cursor: { etag: "v" + reads.length, page: source.config.topic, stale: undefined },
            detail: { pages: 1 },
          };
        },
      });
      ctx.sources.register({ kind: "test-pushed-" + K });
    },
  });
  await kernel.load(plugin);
  const id = "test-plugin-src-" + T;
  const pushed = "test-plugin-pushed-" + T;
  const orphanId = "test-plugin-orphan-" + T;
  sourceIds.push(id, pushed, orphanId);
  await sql`INSERT INTO sources (id, name, kind, config, tier, participation_mode, cursor, next_fetch_at) VALUES
    (${id}, 'Plugin source', ${"test-list-" + K}, ${sql.json({ topic: "ai" })}, 'T2', 'hot_signal', ${sql.json({ stale: 1, initializedAt: new Date().toISOString() })}, '2100-01-01'),
    (${pushed}, 'Pushed source', ${"test-pushed-" + K}, '{}', 'T2', 'hot_signal', null, '2100-01-01'),
    (${orphanId}, 'Orphan source', 'no-such-kind', '{}', 'T2', 'hot_signal', null, '2100-01-01')`;

  const run = await collectSource(id, { force: true });
  assert.deepEqual([run.status, run.found, run.created], ["ok", 3, 3]);
  assert.deepEqual(reads, [{ force: true, firstImport: false }]);
  const [row] = await sql<{ cursor: Record<string, unknown> }[]>`SELECT cursor FROM sources WHERE id = ${id}`;
  assert.equal(row!.cursor.etag, "v1");
  assert.equal(row!.cursor.page, "ai");
  assert.equal("stale" in row!.cursor, false, "an undefined cursor entry removes the key");
  const [fetched] = await sql<{ detail: Record<string, unknown> }[]>`SELECT detail FROM fetch_runs WHERE source_id = ${id} ORDER BY id DESC LIMIT 1`;
  assert.equal(fetched!.detail.pages, 1);

  assert.equal((await collectSource(pushed, { force: true })).status, "skipped", "a kind without a reader is not collected");
  const orphan = await collectSource(orphanId, { force: true });
  assert.equal(orphan.status, "failed");
  assert.match(orphan.error ?? "", /no plugin reads sources of kind no-such-kind/);

  const preview = await previewSource({ id: "preview-" + T, kind: ("test-list-" + K) as never, config: { topic: "ai" } });
  assert.equal(preview.count, 3);
  assert.deepEqual(reads.at(-1), { force: true, firstImport: true });
  await assert.rejects(previewSource({ id: "preview-" + T, kind: ("test-list-" + K) as never, config: { typo: 1 } }), /typo/);
  await assert.rejects(previewSource({ id: "preview-" + T, kind: ("test-pushed-" + K) as never, config: {} }), /preview is not available/);

  const createdId = "test-plugin-created-" + K.replace(/_/g, "-");
  sourceIds.push(createdId);
  const created = await createSource({ id: createdId, name: "Created " + T, kind: "test-list-" + K, config: { topic: "ml" } }, "test");
  assert.equal(created.created, true, "the admin creates sources of a plugin's kind");
  await assert.rejects(createSource({ id: "test-plugin-nokind-" + K, name: "x", kind: "no-such-kind", config: {} }, "test"), /no plugin provides sources of kind no-such-kind/);
  await assert.rejects(createSource({ id: "test-plugin-badkind-" + K, name: "x", kind: "Bad Kind", config: {} }, "test"));

  await kernel.unload(plugin.name);
  assert.equal(sourceKinds().includes("test-list-" + K), false, "unloading removes the kind");
  assert.equal((await collectSource(id, { force: true })).status, "failed", "a source whose plugin is gone fails visibly");
});

test("a plugin's provider joins the free chain in LLM_PROVIDER_ORDER and leaves with it", async () => {
  const saved = process.env.LLM_PROVIDER_ORDER;
  process.env.LLM_PROVIDER_ORDER = "local-free,opencode";
  const plugin = definePlugin({
    name: "test-provider-" + T,
    inject: ["models"],
    apply(ctx) {
      ctx.models.registerProvider({
        id: "local-free",
        configured: () => true,
        route: () => ({ provider: "local-free", service: "local", baseUrl: "http://127.0.0.1:9/v1", apiKey: "none" }),
        candidates: async () => ["tiny"],
        quotaPattern: /out of credits/i,
      });
    },
  });
  try {
    await kernel.load(plugin);
    assert.deepEqual(providerOrder(), ["local-free"]);
    assert.equal(chainOn(), true);
    assert.equal(routeFor("local-free")?.baseUrl, "http://127.0.0.1:9/v1");
    assert.deepEqual(await candidateModels("local-free"), ["tiny"]);
    assert.equal(classifyRejection("local-free", 400, "Out of credits")?.scope, "provider");
    assert.equal(classifyRejection("local-free", 400, "bad request"), null);
    await kernel.unload(plugin.name);
    assert.deepEqual(providerOrder(), []);
    assert.equal(chainOn(), false);
    assert.equal(routeFor("local-free"), null);
    assert.deepEqual(await candidateModels("local-free"), []);
  } finally {
    if (saved === undefined) delete process.env.LLM_PROVIDER_ORDER;
    else process.env.LLM_PROVIDER_ORDER = saved;
  }
});

test("operations alerts go to every channel and report the best outcome", async () => {
  // Both built-in channels are off in tests (no ALERT_WEBHOOK_URL, FEISHU_INTERNAL_ENABLED unset).
  const disabled = await logsOf(async () => assert.equal(await sendAlert("t", ["a"]), "disabled"));
  assert.deepEqual(disabled.map((l) => l.msg), ["alert (not sent: no ALERT_WEBHOOK_URL and FEISHU_INTERNAL_ENABLED is off)"]);

  let answer: NotifyResult | Error = "sent";
  const texts: string[] = [];
  const plugin = definePlugin({
    name: "test-pager-" + T,
    inject: ["notify"],
    apply(ctx) {
      ctx.notify.register({
        channel: "pager",
        async send({ text }) {
          texts.push(text);
          if (answer instanceof Error) throw answer;
          return answer;
        },
      });
    },
  });
  await kernel.load(plugin);
  try {
    assert.equal(await sendAlert("Title", ["line 1", "line 2"]), "sent");
    assert.match(texts[0]!, /Title\nline 1\nline 2$/);
    answer = "deduped";
    assert.equal(await sendAlert("t", []), "skipped");
    answer = "failed";
    assert.equal(await sendAlert("t", []), "failed");
    answer = new Error("pager down");
    const thrown = await logsOf(async () => assert.equal(await sendAlert("t", []), "failed"));
    assert.deepEqual(thrown.map((l) => [l.msg, l.channel, l.error]), [["alert channel failed", "pager", "pager down"]]);
  } finally {
    await kernel.unload(plugin.name);
  }
  assert.deepEqual(notifiers().map((n) => n.channel), ["webhook", "feishu"]);
});

test("TOPKA_PLUGINS loads plugin packages, definePlugin modules and register() modules", async () => {
  const marks = globalThis as { topkaPluginMarks?: string[] };
  marks.topkaPluginMarks = [];
  // The original form: a default function or register(), called once.
  await writeFile(join(dir, "legacy.mjs"), "export default function () { globalThis.topkaPluginMarks.push('legacy'); }\n");
  await writeFile(join(dir, "named.mjs"), "export function register() { globalThis.topkaPluginMarks.push('named'); }\n");
  await writeFile(join(dir, "empty.mjs"), "export const nothing = 1;\n");
  // A plugin object (what definePlugin returns) as the default export.
  await writeFile(join(dir, "object.mjs"), "export default { name: 'test-object-" + T + "', apply(ctx, config) { globalThis.topkaPluginMarks.push('object:' + (config?.greeting ?? 'none')); } };\n");
  // A package whose manifest names its entry, the Topka versions and the processes it runs in.
  const pkg = async (name: string, manifest: Record<string, unknown>) => {
    await mkdir(join(dir, name, "src"), { recursive: true });
    await writeFile(join(dir, name, "package.json"), JSON.stringify({ name, version: "1.0.0", ...manifest }));
    await writeFile(join(dir, name, "src", "index.mjs"), "export default { name: '" + name + "', apply() { globalThis.topkaPluginMarks.push('" + name + "'); } };\n");
  };
  await pkg("pkg-worker-" + T, { engines: { topka: ">=1.0.0" }, topka: { plugin: { entry: "src/index.mjs", processes: ["worker"] } } });
  await pkg("pkg-api-" + T, { engines: { topka: ">=1.0.0" }, topka: { plugin: { entry: "src/index.mjs", processes: ["api"] } } });

  const savedConfig = process.env.TOPKA_PLUGIN_CONFIG;
  process.env.TOPKA_PLUGIN_CONFIG = JSON.stringify({ ["test-object-" + T]: { greeting: "hi" } });
  const list = ["legacy.mjs", "named.mjs", "empty.mjs", "object.mjs", "pkg-worker-" + T, "pkg-api-" + T].map((f) => join(dir, f)).join(", ");
  try {
    const lines = await logsOf(() => loadPluginList(list, "worker"));
    assert.deepEqual(marks.topkaPluginMarks, ["legacy", "named", "object:hi", "pkg-worker-" + T]);
    assert.deepEqual(lines.map((l) => [l.level, l.msg]), [
      ["info", "plugin loaded"], ["info", "plugin loaded"],
      ["warn", "plugin has no default export or register()"],
      ["info", "plugin loaded"], ["info", "plugin loaded"],
      ["info", "plugin skipped in this process"],
    ]);
    assert.deepEqual(kernel.list().filter((p) => p.origin !== "builtin").map((p) => p.name), ["test-object-" + T, "pkg-worker-" + T]);
  } finally {
    if (savedConfig === undefined) delete process.env.TOPKA_PLUGIN_CONFIG;
    else process.env.TOPKA_PLUGIN_CONFIG = savedConfig;
    await kernel.unload("test-object-" + T);
    await kernel.unload("pkg-worker-" + T);
  }

  // Nothing listed, nothing to do; loadPlugins reads TOPKA_PLUGINS once per process.
  await loadPluginList("  ", "api");
  await loadPluginList(undefined, "api");
  const saved = process.env.TOPKA_PLUGINS;
  delete process.env.TOPKA_PLUGINS;
  const first = loadPlugins();
  assert.equal(loadPlugins({ process: "api" }), first);
  await first;
  if (saved !== undefined) process.env.TOPKA_PLUGINS = saved;
});

test("a plugin that cannot load stops the process with the reason", async () => {
  const fails = async (list: string, pattern: RegExp) => {
    const lines = await logsOf(() => assert.rejects(loadPluginList(list, "script"), pattern));
    assert.equal(lines.at(-1)?.msg, "plugin failed to load");
    assert.match(String(lines.at(-1)?.error), pattern);
  };
  await mkdir(join(dir, "too-new"), { recursive: true });
  await writeFile(join(dir, "too-new", "package.json"), JSON.stringify({ name: "too-new", version: "1.0.0", engines: { topka: ">=99.0.0" }, topka: { plugin: { entry: "index.mjs" } } }));
  await fails(join(dir, "too-new"), /not a usable plugin package: needs Topka >=99\.0\.0/);
  await writeFile(join(dir, "throws.mjs"), "export default { name: 'test-throws-" + T + "', apply() { throw new Error('no network'); } };\n");
  await fails(join(dir, "throws.mjs"), /plugin "test-throws-[^"]+" failed to load: no network/);
  await fails(join(dir, "missing.mjs"), /Cannot find module/);

  const savedConfig = process.env.TOPKA_PLUGIN_CONFIG;
  try {
    await writeFile(join(dir, "plain.mjs"), "export default { name: 'test-plain-" + T + "', apply() {} };\n");
    process.env.TOPKA_PLUGIN_CONFIG = "{not json";
    await fails(join(dir, "plain.mjs"), /TOPKA_PLUGIN_CONFIG is not valid JSON/);
    process.env.TOPKA_PLUGIN_CONFIG = "[1]";
    await fails(join(dir, "plain.mjs"), /must be a JSON object keyed by plugin name/);
  } finally {
    if (savedConfig === undefined) delete process.env.TOPKA_PLUGIN_CONFIG;
    else process.env.TOPKA_PLUGIN_CONFIG = savedConfig;
  }
  assert.equal(kernel.list().some((p) => p.origin !== "builtin"), false, "nothing half-loaded stays behind");
});

test("a plugin's chat route answers before the built-in chain and leaves on unload", async () => {
  const plugin = definePlugin({
    name: "test-route-" + T,
    inject: ["models"],
    apply: (ctx) => void ctx.models.registerChatRoute({ id: "test-route-" + T, provider: "t", service: "t", model: () => "m", enabled: () => true, complete: async () => ({ text: "{}" }) }),
  });
  await kernel.load(plugin);
  assert.ok(interactiveChatRoutes().some((r) => r.id === "test-route-" + T));
  await kernel.unload(plugin.name);
  assert.equal(interactiveChatRoutes().some((r) => r.id === "test-route-" + T), false);
});


test("previewSource and collectSource block private, loopback, and cloud-metadata candidate URLs", async () => {
  const kind = "test-ssrf-" + T;
  const badUrls = [
    "http://127.0.0.1/secret",
    "http://169.254.169.254/latest/meta-data/",
    "http://" + ["10", "0", "0", "1"].join(".") + "/internal",
    "http://[::1]/local",
  ];
  const plugin = definePlugin({
    name: "test-ssrf-plugin-" + T,
    inject: ["sources"],
    apply(ctx) {
      ctx.sources.register({
        kind,
        configKeys: ["url"],
        read: async () => ({
          candidates: badUrls.map((url, i) => ({ url, title: "Bad " + i })),
        }),
      });
    },
  });
  await kernel.load(plugin);
  const srcId = "test-ssrf-src-" + T;
  const savedAllow = config.allowPrivateNetworkFetch;
  (config as { allowPrivateNetworkFetch: boolean }).allowPrivateNetworkFetch = false;
  try {
    await sql`INSERT INTO sources (id, name, kind, config, enabled) VALUES (${srcId}, 'SSRF test', ${kind}, '{"url":"https://example.com"}'::jsonb, true)`;
    // Preview must refuse private/metadata URLs with HTTP 400 Invalid
    await assert.rejects(() => previewSource({ id: srcId, kind: kind as never, config: { url: "https://example.com" } }), /blocked candidate URL/i);

    // Collect must NOT store any blocked URL in articles, and must record rejections
    const result = await collectSource(srcId, { force: true });
    assert.equal(result.status, "ok");
    assert.equal(result.created, 0);
    const articles = await sql`SELECT url FROM articles WHERE source_id = ${srcId}`;
    assert.equal(articles.length, 0);
    const rej = await sql`SELECT detail FROM observation_rejections WHERE source_id = ${srcId}`;
    assert.equal(rej.length, badUrls.length);
    assert.ok(rej.every((r) => String(r.detail).startsWith("blocked URL:")));
  } finally {
    (config as { allowPrivateNetworkFetch: boolean }).allowPrivateNetworkFetch = savedAllow;
    await sql`DELETE FROM fetch_runs WHERE source_id = ${srcId}`;
    await sql`DELETE FROM sources WHERE id = ${srcId}`;
    await kernel.unload(plugin.name);
  }
});

test("previewSource and collectSource validate source plugin read() output at runtime", async () => {
  const kind = "test-badread-" + T;
  let nextResult: unknown = null;
  const plugin = definePlugin({
    name: "test-badread-plugin-" + T,
    inject: ["sources"],
    apply(ctx) {
      ctx.sources.register({
        kind,
        configKeys: [],
        read: async () => nextResult as never,
      });
    },
  });
  await kernel.load(plugin);
  const srcId = "test-badread-src-" + T;
  try {
    await sql`INSERT INTO sources (id, name, kind, config, enabled) VALUES (${srcId}, 'Bad read', ${kind}, '{}'::jsonb, true)`;
    for (const [val, re] of [
      [null, /must return an object \{ candidates \}/],
      [{}, /must return a candidates array/],
      [{ candidates: [{ url: "", title: "ok" }] }, /url must be a non-empty string/],
      [{ candidates: [{ url: "https://example.com/a", title: "" }] }, /title must be a non-empty string/],
      [{ candidates: [{ url: "https://example.com/a", title: "ok", publishedAt: new Date("invalid") }] }, /publishedAt must be a valid Date/],
    ] as Array<[unknown, RegExp]>) {
      nextResult = val;
      await assert.rejects(() => previewSource({ id: srcId, kind: kind as never, config: {} }), re);
      const col = await collectSource(srcId, { force: true });
      assert.equal(col.status, "failed");
      assert.match(col.error ?? "", re);
    }
  } finally {
    await sql`DELETE FROM fetch_runs WHERE source_id = ${srcId}`;
    await sql`DELETE FROM sources WHERE id = ${srcId}`;
    await kernel.unload(plugin.name);
  }
});

test("formatFetchError includes error.cause details such as ECONNREFUSED", () => {
  const err = new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:9"), { code: "ECONNREFUSED" }) });
  const msg = formatFetchError(err);
  assert.match(msg, /fetch failed/);
  assert.match(msg, /ECONNREFUSED/);
});

test("docs/plugins.md and examples/plugins/*/package.json manifests pass checkManifest against repo version", async () => {
  const rootPkg = JSON.parse(await readFile("package.json", "utf8")) as { version: string };

  // 1. Every JSON code block in docs/plugins.md that declares a topka.plugin manifest
  const doc = await readFile("docs/plugins.md", "utf8");
  const jsonBlocks = [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);
  let checkedDocManifests = 0;
  for (const block of jsonBlocks) {
    const parsed = JSON.parse(block) as Record<string, unknown>;
    if (parsed.topka && typeof parsed.topka === "object") {
      const res = checkManifest(parsed, rootPkg.version);
      assert.equal(res.ok, true, "docs/plugins.md manifest failed checkManifest: " + (res.ok ? "" : res.problems.join(", ")));
      checkedDocManifests += 1;
    }
  }
  assert.ok(checkedDocManifests >= 1, "expected at least one manifest in docs/plugins.md");

  // 2. Every example plugin package under examples/plugins/*/package.json
  const entries = await readdir("examples/plugins", { withFileTypes: true });
  let checkedExamples = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const pkg = JSON.parse(await readFile(join("examples/plugins", entry.name, "package.json"), "utf8")) as Record<string, unknown>;
    const res = checkManifest(pkg, rootPkg.version);
    assert.equal(res.ok, true, entry.name + " manifest failed checkManifest: " + (res.ok ? "" : res.problems.join(", ")));
    checkedExamples += 1;
  }
  assert.ok(checkedExamples >= 1, "expected at least one example plugin package");
});

test("examples/plugins/changelog-source loads, reads via ctx.fetch, and fails on HTTP error", async () => {
  const mod = await import("../examples/plugins/changelog-source/src/index.ts");
  let registered: any;
  const k = createKernel({
    services: {
      sources: { register: (def) => { registered = def; return () => {}; } },
      models: { registerProvider: () => () => {}, registerChatRoute: () => () => {} },
      notify: { register: () => () => {} },
      mcp: { registerTool: () => () => {}, registerResource: () => () => {} },
    },
    fetch: async (url) => {
      if (url.includes("fail")) {
        return { url, status: 503, ok: false, headers: new Headers(), text: () => "unavailable", json: () => { throw new Error("not json"); } };
      }
      const body = JSON.stringify([{ link: "https://example.com/v2", title: "v2.0", date: "2026-12-01", summary: "New" }]);
      return { url, status: 200, ok: true, headers: new Headers(), text: () => body, json: <T>() => JSON.parse(body) as T };
    },
  });
  await k.load(mod.default);
  assert.equal(registered.kind, "changelog");
  const out = await registered.read({ id: "s", name: "S", kind: "changelog", config: { url: "https://example.com/cl.json" } }, { force: true, firstImport: true });
  assert.equal(out.candidates.length, 1);
  assert.equal(out.candidates[0].url, "https://example.com/v2");
  await assert.rejects(
    () => registered.read({ id: "s", name: "S", kind: "changelog", config: { url: "https://example.com/fail" } }, { force: true, firstImport: true }),
    /HTTP 503/,
  );
});
