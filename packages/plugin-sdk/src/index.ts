// @topka/plugin-sdk: the one package a Topka plugin depends on. A plugin is an object made with
// definePlugin; the kernel (./kernel.ts, used by the core) validates its config and runs apply, and
// undoes everything apply registered when the plugin unloads.
import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { Dispose, ServiceName, TopkaServices } from "./contract.ts";

export * from "./contract.ts";
export { z } from "zod";
export type { StandardSchemaV1 } from "@standard-schema/spec";

export interface PluginLogger {
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

/** What apply receives. Registrations made through it are undone when the plugin unloads. */
export interface PluginContext extends TopkaServices {
  /** The plugin's name. */
  readonly name: string;
  readonly logger: PluginLogger;
  /**
   * Runs setup now and its returned cleanup when the plugin unloads: timers, connections, anything
   * that is not one of the registrations above.
   */
  effect(setup: () => Dispose | void): void;
}

export interface TopkaPlugin<C = undefined> {
  /** Unique among loaded plugins; for a published plugin, its npm package name. */
  name: string;
  /** Services the plugin uses. Asking for one this Topka does not have stops the load. */
  inject?: readonly ServiceName[];
  /**
   * The plugin's settings, as any Standard Schema validator (the SDK re-exports zod as z). Config that
   * does not pass stops the plugin from loading, with the reason; defaults are filled in before apply.
   */
  config?: StandardSchemaV1<unknown, C>;
  apply(ctx: PluginContext, config: C): void | Promise<void>;
}

/** Declares a plugin. Only gives the object its type; nothing runs until the kernel loads it. */
export function definePlugin<C = undefined>(plugin: TopkaPlugin<C>): TopkaPlugin<C> {
  return plugin;
}

/** True for an object that looks like a plugin made with definePlugin (a name and an apply function). */
export function isPlugin(value: unknown): value is TopkaPlugin<unknown> {
  const v = value as { name?: unknown; apply?: unknown } | null;
  return !!v && typeof v === "object" && typeof v.name === "string" && typeof v.apply === "function";
}
