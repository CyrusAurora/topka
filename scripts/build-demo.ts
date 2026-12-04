// Builds the online demo (apps/web/demo) into apps/web/build-demo: the static app under --base, the
// sample issues it ships with (apps/web/demo/sample, one set per language) under data/, and a copy of
// index.html for every page path so GitHub Pages answers each with 200 (404.html covers the rest).
//   node scripts/build-demo.ts [--base /topka/]
// The sample is read relative to the visitor's day (apps/web/demo/sample-data.ts), so an issue page's
// address moves with the calendar: page copies cover the next 180 days of addresses from today.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { daysBetween, issueDay, SAMPLE_LANGS, shiftDay } from "../apps/web/demo/sample-data.ts";

const { values } = parseArgs({ args: process.argv.slice(2), options: { base: { type: "string" } }, strict: true });
const base = values.base ?? "/";
if (!/^\/([A-Za-z0-9._-]+\/)*$/.test(base)) {
  console.error(`--base must look like / or /topka/ (got ${base})`);
  process.exit(2);
}
const web = resolve(import.meta.dirname, "../apps/web");
const sample = join(web, "demo", "sample");
const out = join(web, "build-demo");

execFileSync(process.execPath, [join(resolve(import.meta.dirname, ".."), "node_modules/vite/bin/vite.js"), "build", "-c", "vite.demo.config.ts", "--base", base, "--logLevel", "warn"], {
  cwd: web, stdio: "inherit",
});

cpSync(sample, join(out, "data"), { recursive: true });
const dates = new Set<string>();
let issues = 0;
for (const lang of SAMPLE_LANGS) {
  const meta = JSON.parse(readFileSync(join(sample, lang, "meta.json"), "utf8")) as { latestIssueDate: string };
  const files = existsSync(join(sample, lang, "issues")) ? readdirSync(join(sample, lang, "issues")).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)) : [];
  issues = Math.max(issues, files.length);
  const start = daysBetween(meta.latestIssueDate, issueDay(Date.now(), "UTC"));
  for (let days = start - 1; days <= start + 180; days++) for (const f of files) dates.add(shiftDay(f.slice(0, 10), days));
}

const shell = readFileSync(join(out, "index.html"), "utf8");
const pages = ["today", "archive", "chat", "settings", "projects", "projects/new", "about", "feedback", "login", "register", "privacy", "terms", ...[...dates].map((d) => `issue/${d}`)];
for (const p of pages) {
  mkdirSync(join(out, p), { recursive: true });
  writeFileSync(join(out, p, "index.html"), shell);
}
writeFileSync(join(out, "404.html"), shell);
// Pages serves files as they are (no Jekyll processing).
writeFileSync(join(out, ".nojekyll"), "");
console.log(`demo: built for ${base} with ${issues} sample issue(s) in ${SAMPLE_LANGS.length} languages, ${pages.length} page shells`);
