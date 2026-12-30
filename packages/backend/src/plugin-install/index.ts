// Third-party plugin installation: inspect an npm package or git repository, check its manifest and
// engines.topka before anything is installed, then install it only after an admin confirms that exact
// plan. Packages are installed with lifecycle scripts disabled (--ignore-scripts) into
// <data dir>/plugins, which lives on the data volume. Nothing from a plugin is imported here.
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { checkManifest, type PluginManifest } from "@topka/plugin-sdk/manifest";
import { config } from "../config.ts";
import { topkaVersion } from "../plugins.ts";
import { assertPublicUrl } from "../lib/url.ts";

export class PluginInstallError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "PluginInstallError";
    this.status = status;
  }
}

export interface PluginSource {
  type: "npm" | "git";
  /** What the admin typed. */
  spec: string;
  /** npm: registry URL. git: repository URL without credentials. */
  location: string;
  /** npm: exact version. git: full commit id. */
  resolved: string;
  /** git only: the branch, tag or commit that was asked for. */
  ref?: string;
}

export interface InstallPlan {
  id: string;
  createdAt: string;
  expiresAt: string;
  source: PluginSource;
  manifest: PluginManifest;
  /** sha256 of the plugin's package.json as inspected, re-checked after install. */
  packageJsonSha256: string;
  /** npm only: sha256 of the inspected tarball stored in .plans/<id>.tgz and installed directly. */
  tarballSha256?: string;
  /** npm only: integrity hash reported by npm pack (e.g. sha512-...). */
  integrity?: string;
  dependencies: string[];
  lifecycleScripts: string[];
  replaces: string | null;
}

export interface InstalledPlugin {
  name: string;
  version: string;
  dir: string;
  source: PluginSource;
  enabled: boolean;
  installedAt: string;
  processes?: string[];
}

const PLAN_TTL_MS = 15 * 60_000;
const CMD_TIMEOUT_MS = 120_000;
const SDK_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../plugin-sdk");

export const pluginsRoot = () => join(config.dataDir, "plugins");
const plansDir = () => join(pluginsRoot(), ".plans");
const stateFile = () => join(pluginsRoot(), "installed.json");

/** Environment for npm and git: no credentials from this process, no prompts, no install scripts. */
function toolEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const keep = ["PATH", "HOME", "LANG", "TMPDIR", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "GIT_SSL_CAINFO"];
  const env: NodeJS.ProcessEnv = {};
  for (const k of keep) if (process.env[k]) env[k] = process.env[k];
  return {
    ...env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ASKPASS: "true",
    npm_config_ignore_scripts: "true",
    npm_config_audit: "false",
    npm_config_fund: "false",
    npm_config_update_notifier: "false",
    ...extra,
  };
}

function run(cmd: string, args: string[], cwd: string, extraEnv: Record<string, string> = {}): Promise<string> {
  return new Promise((ok, fail) => {
    execFile(cmd, args, { cwd, env: toolEnv(extraEnv), timeout: CMD_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const detail = String(stderr || (error as Error).message).trim().split("\n").filter((l) => !/token|password|authorization/i.test(l)).slice(-4).join(" ");
        fail(new PluginInstallError(cmd + " failed: " + detail.slice(0, 400), 502));
      } else ok(String(stdout));
    });
  });
}

const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const NPM_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/;
const GIT_REF = /^[0-9A-Za-z][0-9A-Za-z._\/-]*$/;

type Parsed = { type: "npm"; name: string; version: string | null } | { type: "git"; url: string; ref?: string };

/** npm: "name", "name@version", "@scope/name@range". git: "git+https://host/repo.git[#ref]" or "https://host/repo.git[#ref]". */
export function parseSpec(raw: unknown): Parsed {
  const spec = typeof raw === "string" ? raw.trim() : "";
  if (!spec || spec.length > 300) throw new PluginInstallError("Enter an npm package name or an https git URL.");
  if (/^(git\+)?https:\/\//i.test(spec)) {
    const [urlPart, ref] = spec.replace(/^git\+/i, "").split("#", 2) as [string, string?];
    let u: URL;
    try {
      u = new URL(urlPart);
    } catch {
      throw new PluginInstallError("The git URL is not valid.");
    }
    if (u.protocol !== "https:") throw new PluginInstallError("Only https git URLs are allowed.");
    if (u.username || u.password) throw new PluginInstallError("The git URL must not contain credentials.");
    if (ref !== undefined && (!GIT_REF.test(ref) || ref.includes(".."))) throw new PluginInstallError("The git ref is not valid.");
    return { type: "git", url: u.href, ref: ref || undefined };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(spec) || spec.startsWith(".") || spec.startsWith("/") || spec.includes("\\")) {
    throw new PluginInstallError("Use an npm package name, or a git URL starting with https:// or git+https://.");
  }
  const at = spec.startsWith("@") ? spec.indexOf("@", 1) : spec.indexOf("@");
  const name = at > 0 ? spec.slice(0, at) : spec;
  const version = at > 0 ? spec.slice(at + 1) : null;
  if (!NPM_NAME.test(name)) throw new PluginInstallError("Not a valid npm package name: " + name);
  if (version !== null && !NPM_VERSION.test(version)) throw new PluginInstallError("Use an exact version or a dist-tag, not a range: " + version);
  return { type: "npm", name, version };
}

const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

function gitBaseOpts(): string[] {
  return [
    "-c", "core.hooksPath=/dev/null",
    "-c", "core.symlinks=false",
    "-c", "protocol.file.allow=never",
    "-c", "protocol.ext.allow=never",
    "-c", "protocol.ssh.allow=never",
    ...(config.allowPrivateNetworkFetch ? [] : ["-c", "protocol.http.allow=never"]),
    "-c", "http.followRedirects=false",
  ];
}

async function readSafePackageJson(dir: string): Promise<string> {
  const dirReal = await realpath(dir);
  const pkgPath = join(dir, "package.json");
  let stat;
  try {
    stat = await lstat(pkgPath);
  } catch {
    throw new PluginInstallError("The plugin has no package.json at its root.");
  }
  if (stat.isSymbolicLink()) throw new PluginInstallError("The plugin package.json must not be a symlink.");
  const pkgReal = await realpath(pkgPath);
  if (!pkgReal.startsWith(dirReal + sep)) throw new PluginInstallError("The plugin package.json escapes its root.");
  return readFile(pkgReal, "utf8");
}

// core.symlinks=false checks a symlink out as a plain text file containing its target,
// so inspect the Git tree itself before reading the checked-out file.
async function assertGitPackageJson(repo: string, commit: string): Promise<void> {
  const entry = await run("git", [...gitBaseOpts(), "ls-tree", commit, "--", "package.json"], repo);
  if (!entry.trim()) throw new PluginInstallError("The plugin has no package.json at its root.");
  const mode = entry.trim().split(/\s+/)[0];
  if (mode === "120000") {
    throw new PluginInstallError("The plugin package.json must not be a symlink. Commit package.json as a regular file.");
  }
  if (mode !== "100644" && mode !== "100755") {
    throw new PluginInstallError("The plugin package.json must be a regular file.");
  }
}

function parsePackageJson(pkgText: string): Record<string, unknown> {
  try {
    return JSON.parse(pkgText) as Record<string, unknown>;
  } catch {
    throw new PluginInstallError("The plugin package.json is not valid JSON.");
  }
}

async function registryUrl(cwd: string): Promise<string> {
  const fromEnv = process.env.TOPKA_PLUGIN_REGISTRY?.trim();
  const url = fromEnv || (await run("npm", ["config", "get", "registry"], cwd)).trim();
  if (!/^https:\/\//.test(url) && !(config.allowPrivateNetworkFetch && /^http:\/\//.test(url))) throw new PluginInstallError("The npm registry must use https.");
  return url.replace(/\/?$/, "/");
}

interface Inspected {
  source: PluginSource;
  pkgText: string;
  pkg: Record<string, unknown>;
  tarballPath?: string;
  tarballSha256?: string;
  integrity?: string;
}

async function inspectNpm(p: Extract<Parsed, { type: "npm" }>, spec: string, work: string): Promise<Inspected> {
  const registry = await registryUrl(work);
  await assertPublicUrl(registry, config.allowPrivateNetworkFetch);
  const target = p.name + (p.version ? "@" + p.version : "");
  // npm pack downloads the tarball and checks its integrity; --ignore-scripts keeps prepare from running.
  const out = await run("npm", ["pack", target, "--ignore-scripts", "--json", "--pack-destination", work, "--registry", registry], work);
  const packed = JSON.parse(out) as Array<{ filename: string; version: string; integrity?: string }>;
  const file = packed[0]?.filename;
  if (!file || !/^[\w.@+-]+\.tgz$/.test(file)) throw new PluginInstallError("npm pack did not produce a tarball.", 502);
  const tarballPath = join(work, file);
  const tarballSha256 = sha256(await readFile(tarballPath));
  await run("tar", ["-xzf", tarballPath, "--no-same-owner", "--no-same-permissions", "-C", work, "package/package.json"], work);
  const pkgDirStat = await lstat(join(work, "package"));
  if (pkgDirStat.isSymbolicLink()) throw new PluginInstallError("The package archive contains a symlink for package/.");
  const pkgText = await readSafePackageJson(join(work, "package"));
  return {
    source: { type: "npm", spec, location: registry, resolved: packed[0]!.version },
    pkgText,
    pkg: parsePackageJson(pkgText),
    tarballPath,
    tarballSha256,
    ...(typeof packed[0]?.integrity === "string" ? { integrity: packed[0].integrity } : {}),
  };
}

async function inspectGit(p: Extract<Parsed, { type: "git" }>, spec: string, work: string): Promise<Inspected> {
  await assertPublicUrl(p.url, config.allowPrivateNetworkFetch);
  const repo = join(work, "repo");
  const gitOpts = gitBaseOpts();
  await run("git", [...gitOpts, "clone", "--quiet", "--no-recurse-submodules", ...(p.ref && !/^[0-9a-f]{40}$/i.test(p.ref) ? ["--branch", p.ref] : []), "--", p.url, repo], work);
  if (p.ref && /^[0-9a-f]{40}$/i.test(p.ref)) await run("git", [...gitOpts, "checkout", "--detach", "--quiet", p.ref, "--"], repo);
  const commit = (await run("git", ["rev-parse", "HEAD"], repo)).trim();
  await assertGitPackageJson(repo, commit);
  const pkgText = await readSafePackageJson(repo);
  return {
    source: { type: "git", spec, location: p.url, resolved: commit, ...(p.ref ? { ref: p.ref } : {}) },
    pkgText,
    pkg: parsePackageJson(pkgText),
  };
}

async function inspectInto(spec: unknown, work: string): Promise<Inspected & { manifest: PluginManifest }> {
  const parsed = parseSpec(spec);
  const got = parsed.type === "npm" ? await inspectNpm(parsed, String(spec).trim(), work) : await inspectGit(parsed, String(spec).trim(), work);
  const check = checkManifest(got.pkg, topkaVersion());
  if (!check.ok) throw new PluginInstallError("Not a usable plugin for Topka " + topkaVersion() + ": " + check.problems.join("; "));
  if (parsed.type === "npm" && check.manifest.name !== parsed.name) {
    throw new PluginInstallError("The package.json name " + check.manifest.name + " does not match " + parsed.name + ".");
  }
  return { ...got, manifest: check.manifest };
}

async function readState(): Promise<InstalledPlugin[]> {
  try {
    const parsed = JSON.parse(await readFile(stateFile(), "utf8")) as { plugins?: InstalledPlugin[] };
    return Array.isArray(parsed.plugins) ? parsed.plugins : [];
  } catch {
    return [];
  }
}

async function writeState(plugins: InstalledPlugin[]): Promise<void> {
  await mkdir(pluginsRoot(), { recursive: true });
  const tmp = stateFile() + "." + process.pid + ".tmp";
  await writeFile(tmp, JSON.stringify({ plugins }, null, 2) + "\n");
  await rename(tmp, stateFile());
}

export async function listInstalledPlugins(): Promise<InstalledPlugin[]> {
  return readState();
}

/** Directories of enabled installed plugins, for the loader. */
export async function installedPluginDirs(): Promise<string[]> {
  return (await readState()).filter((p) => p.enabled).map((p) => join(pluginsRoot(), p.dir));
}

const safeDirName = (name: string) => name.replace(/^@/, "").replace(/\//g, "__");

/** Step 1: fetch and check the plugin without installing it. Returns what the admin must confirm. */
export async function planInstall(spec: unknown): Promise<InstallPlan> {
  const work = await mkdtemp(join(tmpdir(), "topka-plugin-inspect-"));
  try {
    const got = await inspectInto(spec, work);
    const scripts = (got.pkg.scripts ?? {}) as Record<string, unknown>;
    const lifecycleScripts = ["preinstall", "install", "postinstall", "prepare", "prepublish"].filter((s) => typeof scripts[s] === "string");
    const deps = Object.keys({ ...((got.pkg.dependencies ?? {}) as object), ...((got.pkg.optionalDependencies ?? {}) as object) });
    const existing = (await readState()).find((p) => p.name === got.manifest.name);
    const now = Date.now();
    const plan: InstallPlan = {
      id: randomBytes(16).toString("hex"),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + PLAN_TTL_MS).toISOString(),
      source: got.source,
      manifest: got.manifest,
      packageJsonSha256: sha256(got.pkgText),
      ...(got.tarballSha256 ? { tarballSha256: got.tarballSha256 } : {}),
      ...(got.integrity ? { integrity: got.integrity } : {}),
      dependencies: deps,
      lifecycleScripts,
      replaces: existing ? existing.version : null,
    };
    await mkdir(plansDir(), { recursive: true });
    for (const f of await readdir(plansDir())) {
      if (!f.endsWith(".json")) continue;
      const old = JSON.parse(await readFile(join(plansDir(), f), "utf8").catch(() => "{}")) as { expiresAt?: string };
      if (!old.expiresAt || Date.parse(old.expiresAt) < now) {
        await rm(join(plansDir(), f), { force: true });
        await rm(join(plansDir(), f.replace(/\.json$/, ".tgz")), { force: true });
      }
    }
    if (got.tarballPath) {
      await cp(got.tarballPath, join(plansDir(), plan.id + ".tgz"));
    }
    await writeFile(join(plansDir(), plan.id + ".json"), JSON.stringify(plan), { mode: 0o600 });
    return plan;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function linkSdk(dir: string): Promise<void> {
  // @topka/plugin-sdk is not on npm: installed plugins resolve the copy that ships with this Topka.
  const scope = join(dir, "node_modules", "@topka");
  await mkdir(scope, { recursive: true });
  const link = join(scope, "plugin-sdk");
  await rm(link, { recursive: true, force: true });
  await symlink(SDK_DIR, link, "dir");
}

async function ensureRootPackage(): Promise<void> {
  await mkdir(pluginsRoot(), { recursive: true });
  const pkg = join(pluginsRoot(), "package.json");
  try {
    await writeFile(pkg, JSON.stringify({ name: "topka-installed-plugins", private: true, version: "0.0.0" }, null, 2) + "\n", { flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  await linkSdk(pluginsRoot());
}

/** Step 2: install exactly what was inspected, after the admin confirmed the plan. */
export async function confirmInstall(planId: unknown): Promise<InstalledPlugin> {
  if (typeof planId !== "string" || !/^[0-9a-f]{32}$/.test(planId)) throw new PluginInstallError("Unknown install plan. Inspect the plugin again.");
  const file = join(plansDir(), planId + ".json");
  const tgzFile = join(plansDir(), planId + ".tgz");
  const plan = JSON.parse(await readFile(file, "utf8").catch(() => "null")) as InstallPlan | null;
  if (!plan) throw new PluginInstallError("Unknown or already used install plan. Inspect the plugin again.", 404);
  await rm(file, { force: true }); // single use
  if (Date.parse(plan.expiresAt) < Date.now()) {
    await rm(tgzFile, { force: true });
    throw new PluginInstallError("The install plan expired. Inspect the plugin again.", 410);
  }

  await ensureRootPackage();
  const name = plan.manifest.name;
  const staging = await mkdtemp(join(pluginsRoot(), ".staging-"));
  try {
    let stagedDir: string;
    if (plan.source.type === "npm") {
      if (!plan.tarballSha256 || !existsSync(tgzFile)) {
        throw new PluginInstallError("The inspected package archive is missing. Inspect the plugin again.", 409);
      }
      const tgzBytes = await readFile(tgzFile);
      if (sha256(tgzBytes) !== plan.tarballSha256) {
        throw new PluginInstallError("The inspected package archive changed before install. Inspect the plugin again.", 409);
      }
      await assertPublicUrl(plan.source.location, config.allowPrivateNetworkFetch);
      // Extract the verified tarball directly so the exact inspected bytes are installed, then install
      // any non-SDK dependencies (stripping @topka/plugin-sdk so local file: or unpublished refs work;
      // the bundled SDK is resolved through the plugins directory link).
      await run("tar", ["-xzf", tgzFile, "--no-same-owner", "--no-same-permissions", "-C", staging], staging);
      stagedDir = join(staging, "package");
      const pkgTextRaw = await readSafePackageJson(stagedDir);
      if (sha256(pkgTextRaw) !== plan.packageJsonSha256) throw new PluginInstallError("The plugin changed since it was inspected. Inspect it again.", 409);
      const parsedPkg = JSON.parse(pkgTextRaw) as { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };
      const hadSdk = Boolean(parsedPkg.dependencies?.["@topka/plugin-sdk"] || parsedPkg.optionalDependencies?.["@topka/plugin-sdk"]);
      const otherDeps = Object.keys({ ...parsedPkg.dependencies, ...parsedPkg.optionalDependencies }).filter((d) => d !== "@topka/plugin-sdk");
      if (otherDeps.length) {
        if (hadSdk) {
          const stripped = structuredClone(parsedPkg);
          delete stripped.dependencies?.["@topka/plugin-sdk"];
          delete stripped.optionalDependencies?.["@topka/plugin-sdk"];
          await writeFile(join(stagedDir, "package.json"), JSON.stringify(stripped, null, 2) + "\n");
        }
        try {
          await run("npm", ["install", "--ignore-scripts", "--omit=dev", "--no-audit", "--no-fund", "--registry", plan.source.location], stagedDir);
        } finally {
          if (hadSdk) await writeFile(join(stagedDir, "package.json"), pkgTextRaw);
        }
      }
    } else {
      const repo = join(staging, "repo");
      const gitOpts = gitBaseOpts();
      await assertPublicUrl(plan.source.location, config.allowPrivateNetworkFetch);
      await run("git", [...gitOpts, "clone", "--quiet", "--no-recurse-submodules", "--", plan.source.location, repo], staging);
      await run("git", [...gitOpts, "checkout", "--detach", "--quiet", plan.source.resolved, "--"], repo);
      const head = (await run("git", ["rev-parse", "HEAD"], repo)).trim();
      if (head !== plan.source.resolved) throw new PluginInstallError("The git checkout is not the inspected commit.");
      await assertGitPackageJson(repo, head);
      await rm(join(repo, ".git"), { recursive: true, force: true });
      const pkgTextRaw = await readSafePackageJson(repo);
      if (sha256(pkgTextRaw) !== plan.packageJsonSha256) throw new PluginInstallError("The plugin changed since it was inspected. Inspect it again.", 409);
      const pkg = JSON.parse(pkgTextRaw) as { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };
      const hadSdk = Boolean(pkg.dependencies?.["@topka/plugin-sdk"] || pkg.optionalDependencies?.["@topka/plugin-sdk"]);
      const otherDeps = Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies }).filter((d) => d !== "@topka/plugin-sdk");
      if (otherDeps.length) {
        const registry = await registryUrl(repo);
        await assertPublicUrl(registry, config.allowPrivateNetworkFetch);
        if (hadSdk) {
          const stripped = structuredClone(pkg);
          delete stripped.dependencies?.["@topka/plugin-sdk"];
          delete stripped.optionalDependencies?.["@topka/plugin-sdk"];
          await writeFile(join(repo, "package.json"), JSON.stringify(stripped, null, 2) + "\n");
        }
        try {
          await run("npm", ["install", "--ignore-scripts", "--omit=dev", "--no-audit", "--no-fund", "--registry", registry], repo);
        } finally {
          if (hadSdk) await writeFile(join(repo, "package.json"), pkgTextRaw);
        }
      }
      stagedDir = repo;
    }

    const stagedReal = await realpath(stagedDir);
    const pkgText = await readSafePackageJson(stagedDir);
    if (sha256(pkgText) !== plan.packageJsonSha256) throw new PluginInstallError("The plugin changed since it was inspected. Inspect it again.", 409);
    const check = checkManifest(JSON.parse(pkgText), topkaVersion());
    if (!check.ok) throw new PluginInstallError("Not a usable plugin: " + check.problems.join("; "));
    const entryReal = await realpath(join(stagedDir, check.manifest.topka.plugin.entry)).catch(() => null);
    if (!entryReal || !entryReal.startsWith(stagedReal + sep)) {
      throw new PluginInstallError("The plugin entry file is missing or escapes the plugin directory.");
    }

    const rel = join("packages", safeDirName(name));
    const packagesBase = resolve(pluginsRoot(), "packages");
    const dest = resolve(pluginsRoot(), rel);
    if (!dest.startsWith(packagesBase + sep)) throw new PluginInstallError("Invalid plugin directory.");
    await mkdir(dirname(dest), { recursive: true });
    const backup = dest + ".old-" + process.pid;
    if (existsSync(dest)) await rename(dest, backup);
    try {
      await cp(stagedDir, dest, { recursive: true, dereference: false });
    } catch (e) {
      if (existsSync(backup)) await rename(backup, dest);
      throw e;
    }
    await rm(backup, { recursive: true, force: true });
    await linkSdk(pluginsRoot());

    const state = (await readState()).filter((p) => p.name !== name);
    const entry: InstalledPlugin = {
      name,
      version: check.manifest.version,
      dir: rel,
      source: plan.source,
      enabled: true,
      installedAt: new Date().toISOString(),
      ...(check.manifest.topka.plugin.processes ? { processes: check.manifest.topka.plugin.processes } : {}),
    };
    state.push(entry);
    await writeState(state.sort((a, b) => a.name.localeCompare(b.name)));
    return entry;
  } finally {
    await rm(tgzFile, { force: true });
    await rm(staging, { recursive: true, force: true });
  }
}

export async function setInstalledPluginEnabled(name: string, enabled: boolean): Promise<InstalledPlugin> {
  const state = await readState();
  const p = state.find((x) => x.name === name);
  if (!p) throw new PluginInstallError("No installed plugin named " + name + ".", 404);
  p.enabled = enabled;
  await writeState(state);
  return p;
}

export async function removeInstalledPlugin(name: string): Promise<InstalledPlugin> {
  const state = await readState();
  const p = state.find((x) => x.name === name);
  if (!p) throw new PluginInstallError("No installed plugin named " + name + ".", 404);
  const packagesBase = resolve(pluginsRoot(), "packages");
  const target = resolve(pluginsRoot(), p.dir);
  if (!target.startsWith(packagesBase + sep)) throw new PluginInstallError("Invalid plugin directory.");
  await writeState(state.filter((x) => x.name !== name));
  await rm(target, { recursive: true, force: true });
  return p;
}

export interface IndexEntry {
  name: string;
  description: string;
  author?: string;
  license?: string;
  categories?: string[];
  source: { type: "path" | "npm" | "git"; path?: string; spec?: string; url?: string };
  homepage?: string;
}

/** The static plugin index shipped with Topka (plugins/index.json). */
export async function pluginIndex(): Promise<{ format: number; updated?: string; plugins: IndexEntry[] }> {
  const file = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../plugins/index.json");
  try {
    return JSON.parse(await readFile(file, "utf8")) as { format: number; plugins: IndexEntry[] };
  } catch {
    return { format: 1, plugins: [] };
  }
}
