// The kernel the core loads plugins with. It is built on Cordis (the plugin framework under DeepSeek
// Harness): every registration a plugin makes is a Cordis effect, so unloading the plugin undoes it,
// and config passes the plugin's schema before apply runs. Plugins never see Cordis; only this file
// imports it, so the framework underneath can change without touching a plugin.
import { lookup } from "node:dns/promises";
import net from "node:net";
import { Context } from "@deepseek-ai/cordis";
import { isPlugin, type PluginContext, type PluginFetch, type PluginFetchOptions, type PluginFetchResponse, type PluginLogger, type TopkaPlugin } from "./index.ts";
import { SERVICE_NAMES, type Dispose, type InteractiveChatRoute, type McpInputSchema, type McpResource, type McpTool, type ModelProvider, type Notifier, type ServiceName, type SourceItem, type SourceKind, type SourceSpec, type TopkaServices } from "./contract.ts";

export type PluginState = "loading" | "active" | "failed" | "disposed";

export interface LoadedPlugin {
  name: string;
  /** Where it came from: "builtin", a module path, or a package directory. */
  origin: string;
  state: PluginState;
  error?: string;
}

/** A plugin that could not load: its config did not pass, apply threw, or the plugin itself is malformed. */
export class PluginLoadError extends Error {
  readonly plugin: string;
  constructor(plugin: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PluginLoadError";
    this.plugin = plugin;
  }
}

export type KernelLog = (level: "info" | "warn" | "error", msg: string, fields: Record<string, unknown>) => void;

export interface KernelOptions {
  /** The core's registries. A plugin registers through them; the kernel undoes each registration on unload. */
  services: TopkaServices;
  /** Where plugin log lines go (default: one JSON line on stdout, like the rest of the server). */
  log?: KernelLog;
  /** SSRF-guarded fetch exposed as ctx.fetch (default: built-in public-URL guard with redirect checks). */
  fetch?: PluginFetch;
}

export interface Kernel {
  /** Validates config, runs apply, and resolves once the plugin is active. Rejects with PluginLoadError. */
  load<C>(plugin: TopkaPlugin<C>, config?: unknown, origin?: string): Promise<void>;
  /** Unloads one plugin, undoing what it registered. False when no plugin has that name. */
  unload(name: string): Promise<boolean>;
  /** Loaded plugins, in load order. */
  list(): LoadedPlugin[];
  /** Unloads every plugin, last loaded first. */
  dispose(): Promise<void>;
}

const jsonLog: KernelLog = (level, msg, fields) => console.log(JSON.stringify({ level, msg, ...fields }));

function isPrivateIp(addr: string): boolean {
  const ip = addr.toLowerCase();
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("::ffff:") || ip.startsWith("64:ff9b::")) {
      const tail = ip.startsWith("::ffff:") ? ip.slice(7) : ip.slice(9);
      if (tail.includes(".")) return isPrivateIp(tail);
      const hex = tail.split(":");
      if (hex.length === 2) {
        const hi = Number.parseInt(hex[0]!, 16);
        const lo = Number.parseInt(hex[1]!, 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          return isPrivateIp(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
        }
      }
      return true;
    }
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(ip);
  }
  return true;
}

async function checkPublicUrl(raw: string): Promise<URL> {
  const u = new URL(raw);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Blocked protocol " + u.protocol);
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host === "metadata.google.internal") {
    throw new Error("Blocked host " + host);
  }
  const addrs = net.isIP(host) !== 0 ? [{ address: host }] : await lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error("Blocked private address for " + host);
  return u;
}

/** Fallback SSRF-guarded fetch when createKernel is used outside the Topka server (e.g. unit tests). */
async function defaultPluginFetch(input: string, opts: PluginFetchOptions = {}): Promise<PluginFetchResponse> {
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 20_000);
  const maxRedirects = opts.maxRedirects ?? 5;
  const maxBytes = opts.maxBytes ?? 8 * 1024 * 1024;
  let url = await checkPublicUrl(input);
  for (let hop = 0; ; hop++) {
    const res = await globalThis.fetch(url, {
      method: opts.method ?? "GET",
      headers: opts.headers,
      body: opts.body,
      redirect: "manual",
      signal,
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel();
      if (hop >= maxRedirects) throw new Error("Too many redirects for " + input);
      url = await checkPublicUrl(new URL(res.headers.get("location")!, url).toString());
      continue;
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) throw new Error("Response too large from " + url.hostname);
    const bodyText = new TextDecoder("utf-8").decode(buf);
    return {
      status: res.status,
      ok: res.status >= 200 && res.status < 300,
      url: url.toString(),
      headers: res.headers,
      text: () => bodyText,
      json: <T = unknown>() => JSON.parse(bodyText) as T,
    };
  }
}

interface Entry {
  info: LoadedPlugin;
  fiber: { dispose(): Promise<unknown> };
}

export function createKernel(options: KernelOptions): Kernel {
  const log = options.log ?? jsonLog;
  const fetchFn = options.fetch ?? defaultPluginFetch;
  const root = new Context();
  for (const name of SERVICE_NAMES) {
    if (!options.services[name]) throw new Error("kernel: missing core service " + JSON.stringify(name));
    root.provide(name, options.services[name]);
  }
  const entries = new Map<string, Entry>();
  // Cordis types config per plugin; here the plugin's own schema has the final word, so pass it untyped.
  const plugInto = root.plugin.bind(root) as unknown as (plugin: object, config: unknown) => ReturnType<Context["plugin"]>;

  function contextFor(name: string, ctx: Context, allowed: ReadonlySet<ServiceName>): PluginContext {
    const services = options.services;
    const requireService = (svc: ServiceName) => {
      if (!allowed.has(svc)) {
        throw new Error("plugin " + JSON.stringify(name) + " must declare inject: [" + JSON.stringify(svc) + "] to use ctx." + svc);
      }
    };
    // Each registration is an effect of the plugin's own Cordis fiber: unloading the plugin runs the
    // registry's dispose. The returned function lets the plugin undo one registration earlier.
    const track = (svc: ServiceName, label: string, register: () => Dispose): Dispose => {
      requireService(svc);
      const undo = ctx.effect(() => register(), label);
      return () => void undo();
    };
    const logger: PluginLogger = {
      info: (msg, fields) => log("info", msg, { plugin: name, ...fields }),
      warn: (msg, fields) => log("warn", msg, { plugin: name, ...fields }),
      error: (msg, fields) => log("error", msg, { plugin: name, ...fields }),
    };
    return {
      name,
      logger,
      fetch: fetchFn,
      sources: {
        register: <S extends SourceSpec, I extends SourceItem>(kind: SourceKind<S, I>) => track("sources", "sources.register(" + kind.kind + ")", () => services.sources.register(kind)),
      },
      models: {
        registerProvider: (provider: ModelProvider) => track("models", "models.registerProvider(" + provider.id + ")", () => services.models.registerProvider(provider)),
        registerChatRoute: (route: InteractiveChatRoute) => track("models", "models.registerChatRoute(" + route.id + ")", () => services.models.registerChatRoute(route)),
      },
      notify: {
        register: (notifier: Notifier) => track("notify", "notify.register(" + notifier.channel + ")", () => services.notify.register(notifier)),
      },
      mcp: {
        registerTool: <S extends McpInputSchema>(tool: McpTool<S>) => track("mcp", "mcp.registerTool(" + tool.name + ")", () => services.mcp.registerTool(tool)),
        registerResource: (resource: McpResource) => track("mcp", "mcp.registerResource(" + resource.name + ")", () => services.mcp.registerResource(resource)),
      },
      effect(setup) {
        ctx.effect(() => {
          const cleanup = setup();
          return () => {
            // A cleanup that throws must not stop the rest of the unload; say so instead.
            try {
              cleanup?.();
            } catch (error) {
              logger.error("plugin cleanup failed", { error: (error as Error).message });
            }
          };
        }, "effect");
      },
    };
  }

  const kernel: Kernel = {
    async load<C>(plugin: TopkaPlugin<C>, config?: unknown, origin = "builtin") {
      if (!isPlugin(plugin) || !plugin.name.trim()) throw new PluginLoadError(String((plugin as { name?: unknown } | null)?.name ?? "?"), "not a plugin: expected an object with a name and an apply function (definePlugin)");
      const name = plugin.name;
      if (entries.has(name)) throw new PluginLoadError(name, "plugin " + JSON.stringify(name) + " is already loaded (from " + entries.get(name)!.info.origin + ")");
      const declared = plugin.inject ?? [];
      const unknown = declared.filter((s) => !SERVICE_NAMES.includes(s as ServiceName));
      // A dependency nobody provides would leave the plugin waiting forever: refuse it instead.
      if (unknown.length) throw new PluginLoadError(name, "plugin " + JSON.stringify(name) + " needs unknown services: " + unknown.join(", "));
      const allowed = new Set<ServiceName>(declared);
      const info: LoadedPlugin = { name, origin, state: "loading" };
      const fiber = plugInto(
        {
          name,
          inject: [...declared],
          ...(plugin.config ? { Config: plugin.config } : {}),
          apply: (ctx: Context, cfg: C) => plugin.apply(contextFor(name, ctx, allowed), cfg),
        },
        config,
      );
      entries.set(name, { info, fiber });
      try {
        await fiber;
        info.state = "active";
      } catch (error) {
        info.state = "failed";
        info.error = (error as Error).message;
        entries.delete(name);
        // Whatever apply registered before it threw is undone; nothing half-loaded stays behind.
        await fiber.dispose().catch(() => {});
        throw new PluginLoadError(name, "plugin " + JSON.stringify(name) + " failed to load: " + info.error, { cause: error });
      }
    },

    async unload(name) {
      const entry = entries.get(name);
      if (!entry) return false;
      entries.delete(name);
      await entry.fiber.dispose();
      entry.info.state = "disposed";
      return true;
    },

    list() {
      return [...entries.values()].map((e) => ({ ...e.info }));
    },

    async dispose() {
      for (const name of [...entries.keys()].reverse()) await kernel.unload(name);
    },
  };
  return kernel;
}
