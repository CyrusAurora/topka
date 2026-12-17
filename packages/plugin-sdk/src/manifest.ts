// The manifest of a plugin package: its package.json, with a "topka" field that names the plugin's
// entry module and an "engines.topka" range that says which Topka versions it works with. The core
// reads it before importing anything, so an incompatible plugin never runs.
import semver from "semver";

export type PluginProcess = "api" | "worker" | "script";
export const PLUGIN_PROCESSES: readonly PluginProcess[] = ["api", "worker", "script"];

export interface PluginManifest {
  name: string;
  version: string;
  engines: { topka: string };
  topka: {
    plugin: {
      /** The module to import, relative to the package directory. */
      entry: string;
      /** The processes that load it; all of them when left out. */
      processes?: PluginProcess[];
    };
  };
}

export type ManifestCheck = { ok: true; manifest: PluginManifest } | { ok: false; problems: string[] };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Checks a parsed package.json against the plugin contract and the running Topka version. */
export function checkManifest(pkg: unknown, topkaVersion: string): ManifestCheck {
  const problems: string[] = [];
  if (!isObject(pkg)) return { ok: false, problems: ["package.json is not an object"] };
  if (typeof pkg.name !== "string" || !pkg.name.trim()) problems.push("name is missing");
  if (typeof pkg.version !== "string" || !semver.valid(pkg.version)) problems.push("version is not a semantic version");

  const plugin = isObject(pkg.topka) ? pkg.topka.plugin : undefined;
  if (!isObject(plugin)) problems.push("topka.plugin is missing: a plugin package declares its entry there");
  else {
    const entry = plugin.entry;
    if (typeof entry !== "string" || !entry.trim()) problems.push("topka.plugin.entry is missing");
    else if (entry.startsWith("/") || /^[a-z]+:/i.test(entry) || entry.split(/[\\/]/).includes("..")) problems.push("topka.plugin.entry must be a path inside the package");
    const processes = plugin.processes;
    if (processes !== undefined && (!Array.isArray(processes) || !processes.length || processes.some((p) => !PLUGIN_PROCESSES.includes(p as PluginProcess)))) {
      problems.push("topka.plugin.processes must list some of: " + PLUGIN_PROCESSES.join(", "));
    }
  }

  const range = isObject(pkg.engines) ? pkg.engines.topka : undefined;
  if (typeof range !== "string" || !range.trim()) problems.push("engines.topka is missing: say which Topka versions the plugin works with");
  else if (!semver.validRange(range)) problems.push("engines.topka is not a version range: " + range);
  else if (!semver.satisfies(topkaVersion, range, { includePrerelease: true })) problems.push("needs Topka " + range + ", this is " + topkaVersion);

  return problems.length ? { ok: false, problems } : { ok: true, manifest: pkg as unknown as PluginManifest };
}
