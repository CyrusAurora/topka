// Loads the plugins listed in TOPKA_PLUGINS (comma-separated paths, relative to the process working
// directory or absolute), once, when the process starts. Unset or empty means no plugins, no work.
// An entry is one of:
//   - a plugin package directory: its package.json declares the entry module and the Topka versions it
//     works with (see @topka/plugin-sdk/manifest); a package for other processes is skipped;
//   - a module whose default export is a plugin made with definePlugin (@topka/plugin-sdk);
//   - a module exporting a default function or register(), called once (the original form, still
//     supported).
// A plugin made with definePlugin takes its settings from TOPKA_PLUGIN_CONFIG, a JSON object keyed by
// plugin name; its schema fills in what is left out. A plugin that fails to load stops the process,
// with the reason in the log.
import { readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isPlugin } from "@topka/plugin-sdk";
import { checkManifest, type PluginProcess } from "@topka/plugin-sdk/manifest";
import { bootKernel } from "./kernel.ts";

type Register = () => void | Promise<void>;
interface PluginModule {
  default?: unknown;
  register?: unknown;
}

function registerOf(mod: PluginModule): Register | null {
  const fn = typeof mod.default === "function" ? mod.default : mod.register;
  return typeof fn === "function" ? (fn as Register) : null;
}

let topkaVersionCache: string | null = null;

/** The running Topka version (the workspace root's package.json), which plugin manifests are checked against. */
export function topkaVersion(): string {
  topkaVersionCache ??= (JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string }).version;
  return topkaVersionCache;
}

/** TOPKA_PLUGIN_CONFIG, parsed once: settings per plugin name. */
function pluginConfig(): Record<string, unknown> {
  const raw = process.env.TOPKA_PLUGIN_CONFIG?.trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("TOPKA_PLUGIN_CONFIG is not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("TOPKA_PLUGIN_CONFIG must be a JSON object keyed by plugin name");
  return parsed as Record<string, unknown>;
}

const isDirectory = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const log = (fields: Record<string, unknown>) => console.log(JSON.stringify(fields));

async function loadEntry(entry: string, processName: PluginProcess, configs: Record<string, unknown>): Promise<void> {
  let path = entry.startsWith("/") ? entry : resolve(process.cwd(), entry);
  if (isDirectory(path)) {
    const pkg: unknown = JSON.parse(await readFile(join(path, "package.json"), "utf8"));
    const check = checkManifest(pkg, topkaVersion());
    if (!check.ok) throw new Error("not a usable plugin package: " + check.problems.join("; "));
    const { processes } = check.manifest.topka.plugin;
    if (processes && !processes.includes(processName)) {
      log({ level: "info", msg: "plugin skipped in this process", plugin: entry, process: processName });
      return;
    }
    path = join(path, check.manifest.topka.plugin.entry);
  }
  const mod = (await import(pathToFileURL(path).href)) as PluginModule;
  if (isPlugin(mod.default)) {
    const kernel = await bootKernel();
    await kernel.load(mod.default, configs[mod.default.name], entry);
  } else {
    const register = registerOf(mod);
    if (!register) {
      log({ level: "warn", msg: "plugin has no default export or register()", plugin: entry });
      return;
    }
    await register();
  }
  log({ level: "info", msg: "plugin loaded", plugin: entry });
}

let loading: Promise<void> | null = null;

/** Boots the kernel (built-in plugins) and loads TOPKA_PLUGINS for this process ("script" by default). */
export function loadPlugins(options: { process?: PluginProcess } = {}): Promise<void> {
  loading ??= loadPluginList(process.env.TOPKA_PLUGINS, options.process ?? "script");
  return loading;
}


/** Loads one TOPKA_PLUGINS value for a process; loadPlugins calls it once per process. */
export async function loadPluginList(list: string | undefined, processName: PluginProcess): Promise<void> {
  await bootKernel();
  const raw = list?.trim();
  if (raw) {
    for (const entry of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
      try {
        await loadEntry(entry, processName, pluginConfig());
      } catch (error) {
        log({ level: "error", msg: "plugin failed to load", plugin: entry, error: (error as Error).message });
        throw error;
      }
    }
  }
  await loadInstalledPlugins(processName, pluginConfig());
}

/**
 * Plugins installed by an admin (npm or git) load after TOPKA_PLUGINS. Unlike TOPKA_PLUGINS, one that
 * fails is logged and skipped, so a broken third-party plugin cannot keep the server from starting.
 */
async function loadInstalledPlugins(processName: PluginProcess, configs: Record<string, unknown>): Promise<void> {
  const { installedPluginDirs } = await import("./plugin-install/index.ts");
  for (const dir of await installedPluginDirs()) {
    try {
      await loadEntry(dir, processName, configs);
    } catch (error) {
      log({ level: "error", msg: "installed plugin skipped", plugin: dir, error: (error as Error).message });
    }
  }
}
