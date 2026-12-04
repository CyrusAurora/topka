// The online demo's data check (scripts/pages-check.ts, packages/contracts/src/pages-scan.ts): the
// shipped sample passes; a link to a machine, a key, an unexpected file or a symlink is refused.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { after, test } from "node:test";
import { leakScan } from "@topka/contracts/pages-scan";

const run = promisify(execFile);
const ROOT = new URL("..", import.meta.url).pathname;
const check = path.join(ROOT, "scripts/pages-check.ts");
const tmp = mkdtempSync(path.join(tmpdir(), "pages-check-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
const fails = (re: RegExp) => (e: { stdout?: string; stderr?: string }) => re.test(`${e.stdout}${e.stderr}`);

test("leak scan: patterns, private values and deny-list terms; file names per language", () => {
  assert.deepEqual(leakScan({ "en/meta.json": "{}", "zh-CN/issues/2026-11-25.json": "{}", "today.json": "{}" }), []);
  assert.match(leakScan({ "fr/meta.json": "{}" })[0]!, /unexpected file name/);
  assert.match(leakScan({ "meta.json": `{"u":"http://127.0.0.1:3000"}` }).join(), /local address/);
  assert.match(leakScan({ "meta.json": `{"m":"reader@example.com"}` }).join(), /email address/);
  assert.match(leakScan({ "meta.json": JSON.stringify({ p: ["", "home", "me", ".env"].join("/") }) }).join(), /machine path/);
  assert.match(leakScan({ "meta.json": `{"x":"project-secret"}` }, ["project-secret"]).join(), /private value #1/);
  assert.match(leakScan({ "meta.json": `{"x":"Internal Name"}` }, [], ["internal name"]).join(), /deny-list term #1/);
});

test("pages-check passes the shipped sample and refuses a missing directory, a symlink or an unexpected file", async () => {
  const ok = await run(process.execPath, [check, path.join(ROOT, "apps/web/demo/sample")]);
  assert.match(ok.stdout, /files clean/);
  await assert.rejects(run(process.execPath, [check, path.join(tmp, "missing")]), fails(/no data directory/));
  const dir = path.join(tmp, "check");
  mkdirSync(path.join(dir, "en", "issues"), { recursive: true });
  writeFileSync(path.join(dir, "en", "meta.json"), JSON.stringify({ schema: 1 }));
  writeFileSync(path.join(dir, "en", "issues", "2026-11-17.json"), JSON.stringify({ date: "2026-11-17" }));
  await run(process.execPath, [check, dir]);
  symlinkSync(path.join(dir, "en", "meta.json"), path.join(dir, "en", "today.json"));
  await assert.rejects(run(process.execPath, [check, dir]), fails(/not a regular file/));
  rmSync(path.join(dir, "en", "today.json"));
  writeFileSync(path.join(dir, "en", "today.json"), "{not json");
  await assert.rejects(run(process.execPath, [check, dir]), fails(/not JSON/));
  rmSync(path.join(dir, "en", "today.json"));
  writeFileSync(path.join(dir, "notes.txt"), "x");
  await assert.rejects(run(process.execPath, [check, dir]), fails(/unexpected file name/));
});
