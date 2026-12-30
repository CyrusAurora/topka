// Third-party plugin install: inspect checks the manifest and engines.topka before anything is
// installed, install needs the plan id from inspect, lifecycle scripts never run, and the admin API
// guards every step. npm and git sources are served by local stubs.
import "./setup.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { gzipSync } from "node:zlib";

process.env.ADMIN_PASSWORD = "plugin-install-admin-password";
const dataDir = await mkdtemp(join(tmpdir(), "topka-plugin-data-"));
process.env.TOPKA_DATA_DIR = dataDir;
const { config } = await import("@topka/backend/config");
(config as { allowPrivateNetworkFetch: boolean }).allowPrivateNetworkFetch = true;
const inst = await import("@topka/backend/plugin-install/index");

const work = await mkdtemp(join(tmpdir(), "topka-plugin-src-"));
const marker = join(work, "SCRIPT_RAN");

function pluginPkg(name: string, engines = "^1.1.0", extra: Record<string, unknown> = {}) {
  return { name, version: "0.1.0", type: "module", engines: { topka: engines }, topka: { plugin: { entry: "index.mjs", processes: ["worker"] } }, scripts: { postinstall: "touch " + marker, prepare: "touch " + marker }, ...extra };
}
const pluginCode = "export default { name: 'installed-demo', inject: ['notify'], apply() {} };\n";

// --- tar helper (ustar, multiple files) ---
function tarFiles(files: Array<[string, string]>): Buffer {
  const parts: Buffer[] = [];
  for (const [filePath, content] of files) {
    const data = Buffer.from(content);
    const h = Buffer.alloc(512);
    h.write(filePath, 0);
    h.write("0000644\0", 100);
    h.write("0000000\0", 108);
    h.write("0000000\0", 116);
    h.write(data.length.toString(8).padStart(11, "0") + "\0", 124);
    h.write("00000000000\0", 136);
    h.write("        ", 148);
    h.write("0", 156);
    h.write("ustar\0", 257);
    h.write("00", 263);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
    const pad = Buffer.alloc((512 - (data.length % 512)) % 512);
    parts.push(h, data, pad);
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

// --- local npm registry ---
const packages = new Map<string, Record<string, unknown>>();
const registry = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? "").split("?")[0]!);
  if (url.startsWith("/tarballs/")) {
    const pkg = packages.get(url.slice("/tarballs/".length).replace(/\.tgz$/, ""));
    if (!pkg) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": "application/octet-stream" });
    return void res.end(gzipSync(tarFiles([["package/package.json", JSON.stringify(pkg)], ["package/index.mjs", pluginCode]])));
  }
  const name = url.slice(1);
  const pkg = packages.get(name);
  if (!pkg) return void res.writeHead(404, { "content-type": "application/json" }).end("{}");
  const port = (registry.address() as { port: number }).port;
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ name, "dist-tags": { latest: pkg.version }, versions: { [pkg.version as string]: { ...pkg, dist: { tarball: "http://127.0.0.1:" + port + "/tarballs/" + name + ".tgz" } } } }));
});
await new Promise<void>((r) => registry.listen(0, "127.0.0.1", () => r()));
process.env.TOPKA_PLUGIN_REGISTRY = "http://127.0.0.1:" + (registry.address() as { port: number }).port + "/";
packages.set("topka-plugin-demo", pluginPkg("topka-plugin-demo"));
packages.set("topka-plugin-too-new", pluginPkg("topka-plugin-too-new", ">=99.0.0"));
packages.set("not-a-plugin", { name: "not-a-plugin", version: "1.0.0" });

after(async () => {
  registry.close();
  await rm(work, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

test("specs are parsed strictly: npm names, https git only, no credentials or local paths", () => {
  assert.deepEqual(inst.parseSpec("topka-plugin-demo"), { type: "npm", name: "topka-plugin-demo", version: null });
  assert.deepEqual(inst.parseSpec("@scope/plug@1.2.3"), { type: "npm", name: "@scope/plug", version: "1.2.3" });
  assert.deepEqual(inst.parseSpec("git+https://github.com/o/r.git#v1.0"), { type: "git", url: "https://github.com/o/r.git", ref: "v1.0" });
  for (const bad of ["", "file:../x", "../x", "/abs/path", "git+ssh://github.com/o/r.git", "http://github.com/o/r.git", "https://user:pw@example.com/o/r.git", "git+https://github.com/o/r.git#--upload-pack=x", "name@^1.0.0", "UPPER"]) {
    assert.throws(() => inst.parseSpec(bad), inst.PluginInstallError, bad);
  }
});

test("inspect checks the manifest and engines before install; confirm installs without running scripts", async () => {
  await assert.rejects(inst.planInstall("topka-plugin-too-new"), /needs Topka|not a usable plugin/);
  await assert.rejects(inst.planInstall("not-a-plugin"), /Not a usable plugin/);
  assert.equal((await inst.listInstalledPlugins()).length, 0);

  const plan = await inst.planInstall("topka-plugin-demo");
  assert.equal(plan.source.type, "npm");
  assert.equal(plan.source.resolved, "0.1.0");
  assert.deepEqual(plan.lifecycleScripts, ["postinstall", "prepare"]);
  assert.equal((await inst.listInstalledPlugins()).length, 0, "inspect installs nothing");

  await assert.rejects(inst.confirmInstall("0".repeat(32)), /Unknown/);
  await assert.rejects(inst.confirmInstall("../x"), /Unknown/);
  const installed = await inst.confirmInstall(plan.id);
  assert.equal(installed.name, "topka-plugin-demo");
  assert.equal(installed.enabled, true);
  assert.equal(existsSync(marker), false, "lifecycle scripts did not run");
  const dir = join(dataDir, "plugins", installed.dir);
  assert.equal(existsSync(join(dir, "package.json")), true);
  assert.equal(existsSync(join(dataDir, "plugins", "node_modules", "@topka", "plugin-sdk", "package.json")), true, "SDK linked for installed plugins");
  await assert.rejects(inst.confirmInstall(plan.id), /already used/, "a plan is single use");

  await inst.setInstalledPluginEnabled("topka-plugin-demo", false);
  assert.deepEqual(await inst.installedPluginDirs(), []);
  await inst.setInstalledPluginEnabled("topka-plugin-demo", true);
  assert.equal((await inst.installedPluginDirs()).length, 1);
  await inst.removeInstalledPlugin("topka-plugin-demo");
  assert.equal((await inst.listInstalledPlugins()).length, 0);
  assert.equal(existsSync(dir), false);
});

test("git source: inspect pins the commit, confirm installs that commit, scripts never run", async () => {
  const base = join(work, "git-src");
  const src = join(base, "demo");
  const repo = join(base, "demo.git");
  await mkdir(src, { recursive: true });
  await writeFile(join(src, "package.json"), JSON.stringify(pluginPkg("topka-plugin-git-demo")));
  await writeFile(join(src, "index.mjs"), pluginCode);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: src, stdio: "pipe" });
  git("init", "--quiet", "-b", "main");
  git("add", ".");
  git("commit", "--quiet", "-m", "init");
  execFileSync("git", ["clone", "--quiet", "--bare", src, repo], { stdio: "pipe" });
  const commit = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"]).toString().trim();

  // HTTPS git server: node terminates TLS and hands each request to git http-backend.
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(work, "k.pem"), "-out", join(work, "c.pem"), "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "pipe" });
  const { createServer } = await import("node:https");
  const srv = createServer({ key: await readFile(join(work, "k.pem")), cert: await readFile(join(work, "c.pem")) }, (req, res) => {
    const u = new URL(req.url ?? "/", "https://127.0.0.1");
    const child = spawn("git", ["http-backend"], {
      env: { ...process.env, GIT_PROJECT_ROOT: base, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: u.pathname, REQUEST_METHOD: req.method ?? "GET", QUERY_STRING: u.search.slice(1), CONTENT_TYPE: req.headers["content-type"] ?? "" },
    });
    req.pipe(child.stdin);
    const chunks: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.on("close", () => {
      const all = Buffer.concat(chunks);
      const sep = all.indexOf("\r\n\r\n");
      const head = all.subarray(0, sep).toString();
      let status = 200;
      const headers: Record<string, string> = {};
      for (const line of head.split("\r\n")) {
        const [k, ...v] = line.split(":");
        if (k!.toLowerCase() === "status") status = Number(v.join(":").trim().split(" ")[0]);
        else headers[k!] = v.join(":").trim();
      }
      res.writeHead(status, headers).end(all.subarray(sep + 4));
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const savedCa = process.env.GIT_SSL_CAINFO;
  process.env.GIT_SSL_CAINFO = join(work, "c.pem");
  try {
    const url = "git+https://127.0.0.1:" + (srv.address() as { port: number }).port + "/demo.git";
    const plan = await inst.planInstall(url);
    assert.equal(plan.source.type, "git");
    assert.equal(plan.source.resolved, commit);
    assert.equal((await inst.listInstalledPlugins()).some((x) => x.name === "topka-plugin-git-demo"), false);
    const installed = await inst.confirmInstall(plan.id);
    assert.equal(installed.source.resolved, commit);
    assert.equal(existsSync(marker), false, "lifecycle scripts did not run");
    const dir = join(dataDir, "plugins", installed.dir);
    assert.equal(existsSync(join(dir, "index.mjs")), true);
    assert.equal(existsSync(join(dir, ".git")), false);
    await inst.removeInstalledPlugin("topka-plugin-git-demo");

    // Save a legitimate plan to simulate one inspected before Git symlinks were checked by mode.
    const earlier = await inst.planInstall(url);

    // Git checks symlinks out as plain files (core.symlinks=false); the tree still records the mode.
    // Point at valid JSON too: the link itself must be rejected, not only its non-JSON content.
    await rm(join(src, "package.json"));
    await writeFile(join(src, "real-package.json"), JSON.stringify(pluginPkg("topka-plugin-git-demo")));
    await symlink("real-package.json", join(src, "package.json"));
    for (const branch of ["symlink", "dangling"]) {
      if (branch === "dangling") {
        await rm(join(src, "package.json"));
        await symlink("missing.json", join(src, "package.json"));
      }
      git("add", "-A");
      git("commit", "--quiet", "-m", branch);
      git("push", "--quiet", repo, "main:refs/heads/" + branch);
      await assert.rejects(inst.planInstall(url + "#" + branch), {
        name: "PluginInstallError",
        message: "The plugin package.json must not be a symlink. Commit package.json as a regular file.",
      });
    }

    const linked = execFileSync("git", ["-C", repo, "rev-parse", "refs/heads/symlink"]).toString().trim();
    const linkedText = "real-package.json";
    const planFile = join(dataDir, "plugins", ".plans", earlier.id + ".json");
    const saved = JSON.parse(await readFile(planFile, "utf8")) as Record<string, unknown> & { source: Record<string, unknown> };
    saved.source.resolved = linked;
    saved.packageJsonSha256 = createHash("sha256").update(linkedText).digest("hex");
    await writeFile(planFile, JSON.stringify(saved));
    await assert.rejects(inst.confirmInstall(earlier.id), /package\.json must not be a symlink/);
    assert.equal((await inst.listInstalledPlugins()).some((x) => x.name === "topka-plugin-git-demo"), false);

    // Invalid regular files get a clear error that names package.json.
    await rm(join(src, "package.json"));
    await writeFile(join(src, "package.json"), "not json");
    git("add", "-A");
    git("commit", "--quiet", "-m", "invalid");
    git("push", "--quiet", repo, "main:refs/heads/invalid");
    await assert.rejects(inst.planInstall(url + "#invalid"), /The plugin package\.json is not valid JSON\./);
  } finally {
    if (savedCa === undefined) delete process.env.GIT_SSL_CAINFO;
    else process.env.GIT_SSL_CAINFO = savedCa;
    srv.close();
  }
});

test("regression (issue 1): installed enabled plugin loads when TOPKA_PLUGINS is unset", async () => {
  const pkgName = "topka-plugin-autoload";
  const autoloadCode = "export default { name: 'autoload-demo', inject: ['notify'], apply(ctx) { ctx.notify.register({ channel: 'autoload-test-ch', async send() { return 'sent'; } }); } };\n";
  packages.set(pkgName, pluginPkg(pkgName));
  // Override tarball response for autoload plugin by temporarily serving custom code via a one-off registry entry
  const orig = packages.get(pkgName)!;
  void orig;
  const plan = await inst.planInstall("topka-plugin-demo");
  await inst.confirmInstall(plan.id);
  await inst.setInstalledPluginEnabled("topka-plugin-demo", true);
  // Replace index.mjs with one that registers a notify channel so we can observe apply() ran
  const list = await inst.listInstalledPlugins();
  const entry = list.find((x) => x.name === "topka-plugin-demo")!;
  await writeFile(join(dataDir, "plugins", entry.dir, "index.mjs"), autoloadCode);

  const savedPlugins = process.env.TOPKA_PLUGINS;
  delete process.env.TOPKA_PLUGINS;
  try {
    const { loadPluginList } = await import("@topka/backend/plugins");
    const { sendAlert } = await import("@topka/backend/notify/alert");
    await loadPluginList(undefined, "worker");
    const res = await sendAlert("autoload-check", ["body"]);
    assert.equal(res, "sent", "installed plugin must load when TOPKA_PLUGINS is unset");
  } finally {
    if (savedPlugins === undefined) delete process.env.TOPKA_PLUGINS;
    else process.env.TOPKA_PLUGINS = savedPlugins;
    await inst.removeInstalledPlugin("topka-plugin-demo");
    packages.delete(pkgName);
  }
});

test("regression (issue 3): plugin declaring @topka/plugin-sdk in dependencies installs cleanly", async () => {
  packages.set(
    "topka-plugin-with-sdk",
    pluginPkg("topka-plugin-with-sdk", "^1.1.0", {
      dependencies: { "@topka/plugin-sdk": "file:../topka/packages/plugin-sdk" },
    }),
  );
  try {
    const plan = await inst.planInstall("topka-plugin-with-sdk");
    const installed = await inst.confirmInstall(plan.id);
    const pkgPath = join(dataDir, "plugins", installed.dir, "package.json");
    const pkgJson = JSON.parse(await readFile(pkgPath, "utf8")) as { dependencies?: Record<string, string> };
    assert.equal(pkgJson.dependencies?.["@topka/plugin-sdk"], "file:../topka/packages/plugin-sdk");
    await inst.removeInstalledPlugin("topka-plugin-with-sdk");
  } finally {
    packages.delete("topka-plugin-with-sdk");
  }
});

test("regression (issue 4): tampered planned npm tarball is rejected by tarballSha256", async () => {
  const plan = await inst.planInstall("topka-plugin-demo");
  const tgzPath = join(dataDir, "plugins", ".plans", plan.id + ".tgz");
  const origBytes = await readFile(tgzPath);
  assert.ok(origBytes.length > 0, "plan saves verified tarball");
  const tampered = Buffer.from(origBytes);
  tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff;
  await writeFile(tgzPath, tampered);
  await assert.rejects(
    () => inst.confirmInstall(plan.id),
    /changed before install/,
  );
});

test("install creates the plugins root package once and preserves an existing one", async () => {
  const rootPkg = join(dataDir, "plugins", "package.json");
  const original = await readFile(rootPkg, "utf8").catch(() => null);
  try {
    await rm(rootPkg);
    await inst.confirmInstall((await inst.planInstall("topka-plugin-demo")).id);
    assert.deepEqual(JSON.parse(await readFile(rootPkg, "utf8")), { name: "topka-installed-plugins", private: true, version: "0.0.0" });
    await inst.removeInstalledPlugin("topka-plugin-demo");

    const custom = JSON.stringify({ name: "topka-installed-plugins", private: true, version: "0.0.0", description: "keep me" }) + "\n";
    await writeFile(rootPkg, custom);
    await inst.confirmInstall((await inst.planInstall("topka-plugin-demo")).id);
    assert.equal(await readFile(rootPkg, "utf8"), custom);
    await inst.removeInstalledPlugin("topka-plugin-demo");
  } finally {
    if (original === null) await rm(rootPkg, { force: true });
    else await writeFile(rootPkg, original);
  }
});
