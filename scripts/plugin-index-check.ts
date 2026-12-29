// Checks the static plugin index (plugins/index.json) against the packages it names, so an entry
// cannot point at a missing package or one that this Topka version would refuse to load.
//   node scripts/plugin-index-check.ts        (npm run plugin:index-check)
import { readFileSync } from "node:fs";
import path from "node:path";
import { checkManifest } from "@topka/plugin-sdk/manifest";

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const nonEmptyString = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/** A valid npm package name: "name" or "@scope/name", lowercase, at most 214 characters. */
function isNpmPackageName(name: string): boolean {
  return name.length <= 214 && /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(name);
}

/** The package name inside an install spec such as "name@1.2.3" or "@scope/name@1.2.3". */
function npmNameFromSpec(spec: string): string {
  const at = spec.lastIndexOf("@");
  return at > 0 ? spec.slice(0, at) : spec;
}

/**
 * Every problem with a plugin index (an empty list means the index is good): format 1; each entry
 * names itself, describes itself and says where it comes from — a path inside this tree whose
 * package.json matches the entry and passes the manifest check for `version`, an npm package name,
 * or an https git URL.
 */
export function checkPluginIndex(index: unknown, rootDir: string, version: string): string[] {
  const problems: string[] = [];
  if (!isObject(index)) return ["plugin index is not an object"];
  if (index.format !== 1) problems.push("plugin index format must be 1");
  if (!Array.isArray(index.plugins)) {
    problems.push("plugin index plugins must be an array");
    return problems;
  }

  index.plugins.forEach((entryValue: unknown, at: number) => {
    const label = `plugin index entry ${at}`;
    if (!isObject(entryValue)) {
      problems.push(`${label} is not an object`);
      return;
    }
    const name = nonEmptyString(entryValue.name) ? entryValue.name : null;
    const who = name ?? label;
    if (!name) problems.push(`${label} has no name`);
    if (!nonEmptyString(entryValue.description)) problems.push(`${who} has no description`);
    const source = entryValue.source;
    if (!isObject(source)) {
      problems.push(`${who} has no source`);
      return;
    }
    const type = source.type;
    if (type === "path") {
      if (!nonEmptyString(source.path)) {
        problems.push(`${who} has no source path`);
        return;
      }
      let pkg: unknown;
      try {
        pkg = JSON.parse(readFileSync(path.join(rootDir, source.path, "package.json"), "utf8")) as unknown;
      } catch (error) {
        problems.push(`${who} source path ${source.path} has no readable package.json: ${(error as Error).message}`);
        return;
      }
      if (isObject(pkg) && name && pkg.name !== name) problems.push(`${who} does not match ${source.path}/package.json name ${String(pkg.name ?? "(missing)")}`);
      const check = checkManifest(pkg, version);
      if (!check.ok) for (const problem of check.problems) problems.push(`${who}: ${problem}`);
    } else if (type === "npm") {
      const spec = [source.name, source.package, source.spec].find(nonEmptyString) ?? name;
      if (!spec || !isNpmPackageName(npmNameFromSpec(spec))) problems.push(`${who} npm source ${String(spec ?? "(missing)")} is not a valid npm package name`);
    } else if (type === "git") {
      const url = [source.url, source.spec, source.repository].find(nonEmptyString) ?? "";
      if (!url.startsWith("https://")) problems.push(`${who} git source ${url || "(missing)"} must be an https URL`);
    } else {
      problems.push(`${who} source type ${String(type ?? "(missing)")} must be path, npm or git`);
    }
  });

  return problems;
}

if (import.meta.main) {
  const rootDir = path.resolve(import.meta.dirname, "..");
  const problems: string[] = [];
  let version = "";
  try {
    const pkg = JSON.parse(readFileSync(path.join(rootDir, "package.json"), "utf8")) as { version?: unknown };
    version = typeof pkg.version === "string" ? pkg.version : "";
  } catch (error) {
    problems.push(`root package.json is unreadable: ${(error as Error).message}`);
  }
  if (!version) problems.push("root package.json has no version");
  let index: unknown = null;
  try {
    index = JSON.parse(readFileSync(path.join(rootDir, "plugins", "index.json"), "utf8")) as unknown;
  } catch (error) {
    problems.push(`plugins/index.json is unreadable: ${(error as Error).message}`);
  }
  if (!problems.length) problems.push(...checkPluginIndex(index, rootDir, version));

  if (problems.length) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  console.log("plugin index ok");
}
