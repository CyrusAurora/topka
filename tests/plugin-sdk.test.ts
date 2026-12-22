// @topka/plugin-sdk on its own: what the kernel does with a plugin (config, apply, unload) and what a
// plugin package's manifest must say. The core's real registries are tested in plugin-kernel.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { definePlugin, isPlugin, z, type Dispose, type TopkaServices } from "@topka/plugin-sdk";
import { createKernel, PluginLoadError, type KernelLog } from "@topka/plugin-sdk/kernel";
import { checkManifest } from "@topka/plugin-sdk/manifest";

/** Services that keep what is registered in plain arrays, so a test can see registrations come and go. */
function fakeServices() {
  const live = { sources: [] as string[], providers: [] as string[], routes: [] as string[], notifiers: [] as string[], mcpTools: [] as string[], mcpResources: [] as string[] };
  const add = (list: string[], id: string): Dispose => {
    list.push(id);
    return () => {
      const at = list.indexOf(id);
      if (at >= 0) list.splice(at, 1);
    };
  };
  const services: TopkaServices = {
    sources: { register: (k) => add(live.sources, k.kind) },
    models: { registerProvider: (p) => add(live.providers, p.id), registerChatRoute: (r) => add(live.routes, r.id) },
    notify: { register: (n) => add(live.notifiers, n.channel) },
    mcp: { registerTool: (t) => add(live.mcpTools, t.name), registerResource: (r) => add(live.mcpResources, r.name) },
  };
  return { live, services };
}

const route = (id: string) => ({ id, provider: "p", service: "s", model: () => "m", enabled: () => true, complete: async () => ({ text: "" }) });

test("a plugin registers through its context and unloading undoes every registration", async () => {
  const { live, services } = fakeServices();
  const lines: Array<[string, string, Record<string, unknown>]> = [];
  const log: KernelLog = (level, msg, fields) => lines.push([level, msg, fields]);
  const kernel = createKernel({ services, log });
  let cleaned = 0;
  const plugin = definePlugin({
    name: "everything",
    inject: ["sources", "models", "notify", "mcp"],
    apply(ctx) {
      assert.equal(ctx.name, "everything");
      ctx.sources.register({ kind: "demo" });
      ctx.models.registerProvider({ id: "free", configured: () => true, route: () => null, candidates: async () => [] });
      ctx.models.registerChatRoute(route("chat"));
      ctx.notify.register({ channel: "pager", send: async () => "sent" });
      ctx.mcp.registerTool({ name: "ping", title: "Ping", description: "d", scope: "read", run: async () => ({ text: "pong" }) });
      ctx.mcp.registerResource({ name: "note", title: "Note", description: "d", uri: "topka://note", scope: "read", read: async () => ({ text: "hi" }) });
      ctx.effect(() => () => void (cleaned += 1));
      ctx.effect(() => undefined); // an effect without cleanup is fine
      ctx.logger.info("ready", { n: 1 });
      ctx.logger.warn("careful");
      ctx.logger.error("broken");
    },
  });
  assert.equal(isPlugin(plugin), true);
  await kernel.load(plugin);
  assert.deepEqual(live, { sources: ["demo"], providers: ["free"], routes: ["chat"], notifiers: ["pager"], mcpTools: ["ping"], mcpResources: ["note"] });
  assert.deepEqual(kernel.list(), [{ name: "everything", origin: "builtin", state: "active" }]);
  assert.deepEqual(lines.map(([level, msg, f]) => [level, msg, f.plugin]), [["info", "ready", "everything"], ["warn", "careful", "everything"], ["error", "broken", "everything"]]);

  assert.equal(await kernel.unload("everything"), true);
  assert.deepEqual(live, { sources: [], providers: [], routes: [], notifiers: [], mcpTools: [], mcpResources: [] });
  assert.equal(cleaned, 1);
  assert.deepEqual(kernel.list(), []);
  assert.equal(await kernel.unload("everything"), false, "unloading twice is a no-op");
});

test("a registration can be undone early, and unloading does not undo it twice", async () => {
  const { live, services } = fakeServices();
  const kernel = createKernel({ services, log: () => {} });
  let undo: Dispose = () => {};
  await kernel.load(definePlugin({ name: "early", inject: ["models"], apply(ctx) {
    undo = ctx.models.registerChatRoute(route("a"));
    ctx.models.registerChatRoute(route("b"));
  } }), undefined, "/plugins/early.ts");
  assert.equal(kernel.list()[0]!.origin, "/plugins/early.ts");
  undo();
  assert.deepEqual(live.routes, ["b"]);
  await kernel.dispose();
  assert.deepEqual(live.routes, []);
});

test("config passes the plugin's schema: defaults are filled in, bad config stops the load", async () => {
  const { live, services } = fakeServices();
  const kernel = createKernel({ services, log: () => {} });
  const seen: unknown[] = [];
  const plugin = definePlugin({
    name: "configured",
    inject: ["sources"],
    config: z.object({ limit: z.number().int().positive().default(5), label: z.string().optional() }).strict(),
    apply(ctx, config) {
      seen.push(config);
      ctx.sources.register({ kind: "k-" + config.limit });
    },
  });
  await kernel.load(plugin, {});
  assert.deepEqual(seen, [{ limit: 5 }]);
  await kernel.unload("configured");
  await kernel.load(plugin, { limit: 7, label: "x" });
  assert.deepEqual(seen.at(-1), { limit: 7, label: "x" });
  await kernel.unload("configured");

  for (const bad of [{ limit: -1 }, { limit: "7" }, { other: true }]) {
    await assert.rejects(kernel.load(plugin, bad), (e: unknown) => e instanceof PluginLoadError && e.plugin === "configured" && /invalid config/.test(e.message));
  }
  assert.deepEqual(live.sources, [], "no registration from a plugin whose config failed");
  assert.deepEqual(kernel.list(), []);
  await kernel.load(plugin, {});
  assert.deepEqual(kernel.list().map((p) => p.state), ["active"], "the same name loads once its config is right");
});

test("a plugin whose apply throws leaves nothing behind", async () => {
  const { live, services } = fakeServices();
  const kernel = createKernel({ services, log: () => {} });
  let cleaned = false;
  const failing = definePlugin({ name: "half", inject: ["sources"], async apply(ctx) {
    ctx.sources.register({ kind: "half" });
    ctx.effect(() => () => void (cleaned = true));
    await Promise.resolve();
    throw new Error("upstream unreachable");
  } });
  await assert.rejects(kernel.load(failing), (e: unknown) => e instanceof PluginLoadError && e.message === 'plugin "half" failed to load: upstream unreachable' && (e.cause as Error).message === "upstream unreachable");
  assert.deepEqual(live.sources, []);
  assert.equal(cleaned, true);
  assert.deepEqual(kernel.list(), []);
});

test("a registry that refuses a registration fails the load the same way", async () => {
  const { services } = fakeServices();
  services.sources.register = (k) => {
    throw new Error("source kind " + JSON.stringify(k.kind) + " is already registered");
  };
  const kernel = createKernel({ services, log: () => {} });
  await assert.rejects(kernel.load(definePlugin({ name: "dup", inject: ["sources"], apply: (ctx) => void ctx.sources.register({ kind: "rss" }) })), /plugin "dup" failed to load: source kind "rss" is already registered/);
});

test("malformed plugins, duplicate names and unknown services are refused before anything runs", async () => {
  const { services } = fakeServices();
  const kernel = createKernel({ services, log: () => {} });
  for (const bad of [null, {}, { name: "x" }, { name: "  ", apply() {} }, { name: 3, apply() {} }]) {
    await assert.rejects(kernel.load(bad as never), (e: unknown) => e instanceof PluginLoadError && /not a plugin/.test(e.message));
  }
  let applied = 0;
  const once = definePlugin({ name: "once", apply: () => void (applied += 1) });
  await kernel.load(once);
  await assert.rejects(kernel.load(once, undefined, "/other/path.ts"), /"once" is already loaded \(from builtin\)/);
  await assert.rejects(kernel.load(definePlugin({ name: "greedy", inject: ["sources", "database" as never], apply() {} })), /needs unknown services: database/);
  assert.equal(applied, 1);
  assert.deepEqual(kernel.list().map((p) => p.name), ["once"]);
});

test("a cleanup that throws is logged and the unload still finishes", async () => {
  const { live, services } = fakeServices();
  const lines: Array<[string, string, Record<string, unknown>]> = [];
  const kernel = createKernel({ services, log: (level, msg, fields) => lines.push([level, msg, fields]) });
  await kernel.load(definePlugin({ name: "messy", inject: ["sources"], apply(ctx) {
    ctx.effect(() => () => {
      throw new Error("socket already closed");
    });
    ctx.sources.register({ kind: "messy" });
  } }));
  assert.equal(await kernel.unload("messy"), true);
  assert.deepEqual(live.sources, []);
  assert.deepEqual(lines, [["error", "plugin cleanup failed", { plugin: "messy", error: "socket already closed" }]]);
});

test("dispose unloads the last loaded plugin first", async () => {
  const { services } = fakeServices();
  const kernel = createKernel({ services, log: () => {} });
  const order: string[] = [];
  for (const name of ["a", "b", "c"]) await kernel.load(definePlugin({ name, apply: (ctx) => ctx.effect(() => () => void order.push(name)) }));
  await kernel.dispose();
  assert.deepEqual(order, ["c", "b", "a"]);
});

test("the kernel needs every core service and logs JSON lines by default", async () => {
  assert.throws(() => createKernel({ services: { sources: { register: () => () => {} } } as never }), /missing core service "models"/);
  const { services } = fakeServices();
  const kernel = createKernel({ services });
  const printed: string[] = [];
  const original = console.log;
  console.log = (line: string) => void printed.push(line);
  try {
    await kernel.load(definePlugin({ name: "talker", apply: (ctx) => ctx.logger.info("hello", { n: 2 }) }));
  } finally {
    console.log = original;
  }
  assert.deepEqual(printed.map((l) => JSON.parse(l)), [{ level: "info", msg: "hello", plugin: "talker", n: 2 }]);
});

const manifest = (over: Record<string, unknown> = {}) => ({
  name: "topka-plugin-demo",
  version: "0.1.0",
  engines: { topka: "^1.0.0" },
  topka: { plugin: { entry: "./src/index.ts" } },
  ...over,
});

test("a manifest names its entry and the Topka versions it works with", () => {
  const ok = checkManifest(manifest({ topka: { plugin: { entry: "dist/index.js", processes: ["worker"] } } }), "1.0.3");
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.ok && ok.manifest.topka.plugin.processes, ["worker"]);
  assert.equal(checkManifest(manifest(), "1.1.0").ok, true);
  assert.equal(checkManifest(manifest({ engines: { topka: ">=1.1.0-0" } }), "1.1.0-rc.1").ok, true, "pre-releases count");

  const problems = (pkg: unknown, version = "1.0.3") => {
    const r = checkManifest(pkg, version);
    return r.ok ? [] : r.problems;
  };
  assert.deepEqual(problems(manifest(), "2.0.0"), ["needs Topka ^1.0.0, this is 2.0.0"]);
  assert.deepEqual(problems(manifest({ engines: {} })), ["engines.topka is missing: say which Topka versions the plugin works with"]);
  assert.deepEqual(problems(manifest({ engines: { topka: "soon" } })), ["engines.topka is not a version range: soon"]);
  assert.deepEqual(problems(manifest({ topka: undefined })), ["topka.plugin is missing: a plugin package declares its entry there"]);
  assert.deepEqual(problems(manifest({ topka: { plugin: {} } })), ["topka.plugin.entry is missing"]);
  for (const entry of ["/etc/passwd", "../outside.ts", "src/../../x.ts", "file:///x.ts", "C:\\x.ts"]) {
    assert.deepEqual(problems(manifest({ topka: { plugin: { entry } } })), ["topka.plugin.entry must be a path inside the package"], entry);
  }
  for (const processes of [[], ["web"], "api"]) {
    assert.deepEqual(problems(manifest({ topka: { plugin: { entry: "i.ts", processes } } })), ["topka.plugin.processes must list some of: api, worker, script"]);
  }
  assert.deepEqual(problems(manifest({ name: "", version: "one" })), ["name is missing", "version is not a semantic version"]);
  assert.deepEqual(problems(null), ["package.json is not an object"]);
  assert.deepEqual(problems([]), ["package.json is not an object"]);
});


test("inject is enforced at runtime: calling an undeclared service throws", async () => {
  const { services } = fakeServices();
  const kernel = createKernel({ services });
  const cases: Array<["sources" | "models" | "notify" | "mcp", (ctx: any) => void]> = [
    ["sources", (ctx) => ctx.sources.register({ kind: "x" })],
    ["models", (ctx) => ctx.models.registerChatRoute(route("x"))],
    ["notify", (ctx) => ctx.notify.register({ channel: "x", send: async () => "sent" })],
    ["mcp", (ctx) => ctx.mcp.registerTool({ name: "x", title: "X", description: "d", scope: "read", run: async () => ({ text: "ok" }) })],
  ];
  for (const [svc, fn] of cases) {
    await assert.rejects(
      () => kernel.load(definePlugin({ name: "no-" + svc, apply: (ctx) => void fn(ctx) })),
      new RegExp('must declare inject: \\["' + svc + '"\\] to use ctx\\.' + svc),
    );
  }
});

test("ctx.fetch refuses loopback, private network, cloud metadata, and non-http URLs by default", async () => {
  const { services } = fakeServices();
  const kernel = createKernel({ services });
  let pluginFetch: ((url: string) => Promise<unknown>) | undefined;
  await kernel.load(
    definePlugin({
      name: "fetcher",
      apply(ctx) {
        pluginFetch = (url) => ctx.fetch(url);
      },
    }),
  );
  assert.ok(pluginFetch);
  for (const url of [
    "http://127.0.0.1/secret",
    "http://169.254.169.254/latest/meta-data/",
    "http://" + ["10", "0", "0", "1"].join(".") + "/internal",
    "http://[::ffff:127.0.0.1]/mapped",
    "http://[::1]/local",
    "file:///etc/passwd",
  ]) {
    await assert.rejects(() => pluginFetch!(url), /private|protocol/i, "expected refusal for " + url);
  }
});
