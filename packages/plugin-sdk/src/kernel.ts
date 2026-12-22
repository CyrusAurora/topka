// The kernel the core loads plugins with. It is built on Cordis (the plugin framework under DeepSeek
// Harness): every registration a plugin makes is a Cordis effect, so unloading the plugin undoes it,
// and config passes the plugin's schema before apply runs. Plugins never see Cordis; only this file
// imports it, so the framework underneath can change without touching a plugin.
import { Context } from "@deepseek-ai/cordis";
import { isPlugin, type PluginContext, type PluginLogger, type TopkaPlugin } from "./index.ts";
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

interface Entry {
  info: LoadedPlugin;
  fiber: { dispose(): Promise<unknown> };
}

export function createKernel(options: KernelOptions): Kernel {
  const log = options.log ?? jsonLog;
  const root = new Context();
  for (const name of SERVICE_NAMES) {
    if (!options.services[name]) throw new Error("kernel: missing core service " + JSON.stringify(name));
    root.provide(name, options.services[name]);
  }
  const entries = new Map<string, Entry>();
  // Cordis types config per plugin; here the plugin's own schema has the final word, so pass it untyped.
  const plugInto = root.plugin.bind(root) as unknown as (plugin: object, config: unknown) => ReturnType<Context["plugin"]>;

  function contextFor(name: string, ctx: Context): PluginContext {
    const services = options.services;
    // Each registration is an effect of the plugin's own Cordis fiber: unloading the plugin runs the
    // registry's dispose. The returned function lets the plugin undo one registration earlier.
    const track = (label: string, register: () => Dispose): Dispose => {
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
      sources: {
        register: <S extends SourceSpec, I extends SourceItem>(kind: SourceKind<S, I>) => track("sources.register(" + kind.kind + ")", () => services.sources.register(kind)),
      },
      models: {
        registerProvider: (provider: ModelProvider) => track("models.registerProvider(" + provider.id + ")", () => services.models.registerProvider(provider)),
        registerChatRoute: (route: InteractiveChatRoute) => track("models.registerChatRoute(" + route.id + ")", () => services.models.registerChatRoute(route)),
      },
      notify: {
        register: (notifier: Notifier) => track("notify.register(" + notifier.channel + ")", () => services.notify.register(notifier)),
      },
      mcp: {
        registerTool: <S extends McpInputSchema>(tool: McpTool<S>) => track("mcp.registerTool(" + tool.name + ")", () => services.mcp.registerTool(tool)),
        registerResource: (resource: McpResource) => track("mcp.registerResource(" + resource.name + ")", () => services.mcp.registerResource(resource)),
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
      const unknown = (plugin.inject ?? []).filter((s) => !SERVICE_NAMES.includes(s as ServiceName));
      // A dependency nobody provides would leave the plugin waiting forever: refuse it instead.
      if (unknown.length) throw new PluginLoadError(name, "plugin " + JSON.stringify(name) + " needs unknown services: " + unknown.join(", "));
      const info: LoadedPlugin = { name, origin, state: "loading" };
      const fiber = plugInto(
        {
          name,
          inject: [...(plugin.inject ?? [])],
          ...(plugin.config ? { Config: plugin.config } : {}),
          apply: (ctx: Context, cfg: C) => plugin.apply(contextFor(name, ctx), cfg),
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
