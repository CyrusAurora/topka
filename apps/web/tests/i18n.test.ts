// Reader chrome catalog (ADR 0004 D): zh-CN matches current Chinese labels; en differs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromeStrings, navStrings, normalizeUiLocale } from "../app/lib/i18n.ts";

test("zh-CN nav strings match current Chinese labels", () => {
  const s = navStrings("zh-CN");
  assert.deepEqual([s.today, s.archive, s.chat, s.settings, s.about, s.feedback], ["今日", "往期", "对话", "设置", "关于", "反馈"]);
});

test("en nav strings differ (Today etc.)", () => {
  const s = navStrings("en");
  assert.deepEqual([s.today, s.archive, s.chat, s.settings, s.about, s.feedback], ["Today", "Archive", "Chat", "Settings", "About", "Feedback"]);
});

test("theme + skip + error chrome: en differs, zh-CN is Chinese", () => {
  const zh = chromeStrings("zh-CN");
  const en = chromeStrings("en");
  assert.deepEqual([zh.dark, zh.light, zh.system], ["深色", "浅色", "跟随系统"]);
  assert.deepEqual([en.dark, en.light, en.system], ["Dark", "Light", "System"]);
  assert.equal(zh.backToToday, "回到今日");
  assert.equal(en.backToToday, "Back to Today");
  assert.equal(zh.skipToMain, "跳到正文");
  assert.equal(en.skipToMain, "Skip to content");
  assert.equal(zh.loginButton, "登录");
  assert.equal(en.loginTitle, "Sign in");
  assert.equal(zh.settingsTitle, "设置");
  assert.equal(en.settingsTitle, "Settings");
  assert.equal(normalizeUiLocale("en"), "en");
  assert.equal(normalizeUiLocale("junk"), "zh-CN");
});

// ---------------------------------------------------------------------------------------------
// The whole dictionary: same keys in every locale, no Chinese left in the English UI's source, and
// the Chinese copy itself unchanged by moving it into the dictionaries.
// ---------------------------------------------------------------------------------------------
import { readFileSync } from "node:fs";
import { messages } from "../app/lib/i18n.ts";
import { appFiles, CJK, piecesOf, scan } from "./cjk-scan.ts";

/** path → "string" | "function/<arity>" | "array/<length>" for every leaf. */
function shapeOf(value: unknown, path = "", out: Record<string, string> = {}): Record<string, string> {
  if (typeof value === "string") out[path] = "string";
  else if (typeof value === "function") out[path] = `function/${value.length}`;
  else if (Array.isArray(value)) {
    out[path] = `array/${value.length}`;
    value.forEach((v, i) => shapeOf(v, `${path}[${i}]`, out));
  } else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) shapeOf(v, path ? `${path}.${k}` : k, out);
  else out[path] = typeof value;
  return out;
}

test("zh-CN and en dictionaries have exactly the same keys, and the same kind of value under each", () => {
  const zh = shapeOf(messages("zh-CN"));
  const en = shapeOf(messages("en"));
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort(), "same key set");
  assert.deepEqual(en, zh, "a string where Chinese has a string, a function of the same arity where it has a function");
});

test("the feedback sent screen's button returns to Today", () => {
  assert.equal(messages("zh-CN").feedback.done.backToToday, "回到今日");
  assert.equal(messages("en").feedback.done.backToToday, "Back to Today");
});

test("the empty Today page's second button opens a new project without making it a first step", () => {
  assert.equal(messages("zh-CN").magazine.goCreate, "新建项目");
  assert.equal(messages("en").magazine.goCreate, "New project");
});

test("every English string is English (only the language switch names Chinese in Chinese)", () => {
  const leaks: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (typeof v === "string") { if (CJK.test(v) && !path.endsWith(".localeZh")) leaks.push(`${path}: ${v}`); }
    else if (typeof v === "function") {
      // Every argument kind a message takes (counts, names, lists, flags), so each branch is seen.
      let called = 0;
      for (const arg of [0, 1, 2, "x", ["a", "b"], true, false]) {
        let sample: unknown;
        try { sample = (v as (...a: unknown[]) => unknown)(...Array.from({ length: v.length }, () => arg)); } catch { continue; }
        called++;
        if (typeof sample === "string" && CJK.test(sample)) leaks.push(`${path}(${JSON.stringify(arg)}): ${sample}`);
      }
      if (!called) leaks.push(`${path}(): throws for every sample argument`);
    } else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(messages("en"), "en");
  assert.deepEqual(leaks, []);
});

test("no Chinese text in the web app's source outside the zh dictionaries (comments and regexes aside)", () => {
  const hits = scan().map((h) => `${h.file}:${h.line} ${h.text}`);
  assert.deepEqual(hits, [], `move these into app/lib/locales/ (or mark data-derived literals i18n-data):\n${hits.join("\n")}`);
});

// Deliberate changes to the Chinese copy made together with the move (old piece → why).
const ZH_CHANGED: Record<string, string> = {
  // Trial 2026-11-25 (round 3): reader pages name no server variable, the wizard speaks plainly and counts right.
  "provider（字母、数字、连字符）": "a key's field is called 「名称」",
  "个包内来源持续更新。": "the wizard counts picked sources against the pack",
  "；另有": "same line as above",
  "重点看": "same line as above (重点看勾选的 N 个来源)",
  "以下是我理解的跟踪方向，确认后开始跟踪：": "no model is involved in the wizard; no first person",
  "来源包摘要": "repeated the purpose row",
  "还没接模型（或 MODEL_CALLS_ENABLED=false），新文章不会被分析，也就不出卡片。": "reader copy names no server variable",
  "这些是从渠道发现的线索，还没有保住可核查的原文，不能算更新。": "「保住」 was the wrong word",
  "采集还没开（COLLECT_ENABLED=false），打开后项目才会收到新内容。": "reader copy names no server variable",
  "采集还没开：在 .env 里设 COLLECT_ENABLED=true，再运行 docker compose up -d。": "reader copy names no server variable",
  // 2026-11-25 review round 2: the AI labels above the cards and in the opened card read as defensive noise.
  "摘要由 AI 生成。": "removed from the masthead",
  "标题和摘要由 AI 生成。": "removed from the project page",
  "讲了什么 · AI 摘要": "the opened card shows the summary itself",
  "项目今日": "a project row in 设置 opens the project's page; the row itself is the link",
  "这个站点没开放自带 Key（管理员设置 KEY_ENCRYPTION_SECRET 后可用）。": "reader copy names no server variable",
  // Trial 2026-11-10: the project page counted "N 个来源 · 自 X 起" next to a different source count.
  "个来源 · 自": "project page now says 「关联 N 个信源 · 开着 M 个」 and which time window it shows",
  "起": "same line as above",
  // Trial 2026-11-10: the reminder hard-coded 台北时间 whatever zone the reader picked.
  "每天 08:00（台北时间）固定的 3 件会出现在一个只属于你的 Atom 订阅地址里：放进任意 RSS 阅读器（Feedly、Inoreader、NetNewsWire、Reeder…），新一期一到就提醒你。不发邮件、不推送。": "now names the reader's own time zone",
  // Trial 2026-11-10: three different collection-frequency claims; the wizard now states the real one.
  "采集每天早晚各跑一次，新动态会进简报。": "replaced by the per-source interval wording (15 minutes to a few hours)",
  // The site has no search any more; the example names what readers do report.
  "例如：我在搜索“OpenAI”时遇到……我原本想……": "now about an item in the reader's issue",
  "这个站点还不能保存自己的 Key。": "the key section is left out where the site cannot store keys",
  // The public API, MCP and site-wide RSS are retired; copy names only what readers have.
  "也可以用 RSS、API、MCP 订阅": "dropped; the publish step already names the reader's own feed",
  "期日报": "now 期: the figure counts readers' issues",
  "本站网站、RSS、公开 API 与 MCP 的使用规则。": "now names the site and its feeds",
  "这个实例暂时关闭了模型调用，对话用不了。请稍后再试，或联系管理员。": "says what happened, in the reader's words",
  "这个实例还没配置模型，也没开放「自带 Key」，对话暂时用不了。请联系管理员。": "says what happened, in the reader's words",
  "实例的模型（可用）": "the settings model line says whose model, in the reader's words",
  "不可用：这个实例关闭了模型调用": "the settings model line says whose model, in the reader's words",
  "没有可用的模型：在下面填你自己的 Key 就能对话": "the settings model line says whose model, in the reader's words",
  "没有可用的模型：实例没配置，也没开放自带 Key": "the settings model line says whose model, in the reader's words",
};

// fixtures/zh-CN-copy.json was regenerated on 2026-11-25 after the user-facing copy pass (hedges and
// repeated explanations cut) and again when the inherited site layer was retired (reset monitor,
// content-group pushes, search-engine controls); changes after that are listed above.
test("the Chinese copy is unchanged: every Chinese piece the UI had is still in the source", () => {
  const before: string[] = JSON.parse(readFileSync(new URL("./fixtures/zh-CN-copy.json", import.meta.url), "utf8"));
  const now = new Set(appFiles().flatMap(piecesOf));
  const lost = before.filter((p) => !now.has(p) && !(p in ZH_CHANGED));
  assert.deepEqual(lost, [], "a Chinese string disappeared or changed; restore it, or list it in ZH_CHANGED with the reason");
});

test("pages never draw from the Chinese dictionary directly (only through the page's locale)", async () => {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const root = join(import.meta.dirname, "../app");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { if (name !== "locales") walk(p); }
      else if (/\.(ts|tsx)$/.test(name) && !p.endsWith(join("lib", "i18n.ts"))) files.push(p);
    }
  };
  walk(root);
  const sources = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));
  // A Chinese constant may be exported for tests, but no app code may render it.
  const zhConsts: string[] = [];
  for (const src of sources.values()) for (const m of src.matchAll(/export const (\w+)(?::[^=]+)? = zh\b/g)) zhConsts.push(m[1]!);
  const leaks: string[] = [];
  for (const [file, src] of sources) {
    for (const name of zhConsts) {
      const uses = src.match(new RegExp(`\\b${name}\\b`, "g"))?.length ?? 0;
      const defs = src.match(new RegExp(`export const ${name}\\b`, "g"))?.length ?? 0;
      if (uses > defs) leaks.push(`${file.slice(root.length + 1)} uses ${name}`);
    }
    if (/\b(messages|chromeStrings|navStrings)\("zh-CN"\)/.test(src)) leaks.push(`${file.slice(root.length + 1)} asks for the Chinese strings by name`);
    if (file.includes(`${join("app", "routes")}`) && /import \{[^}]*\bzh\b[^}]*\} from "[^"]*locales\//.test(src)) leaks.push(`${file.slice(root.length + 1)} imports a zh dictionary`);
  }
  assert.deepEqual(leaks, []);
});

test("every model capability the admin lists has a name in both languages (the Chinese one is the backend's)", async () => {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { zh, en } = await import("../app/lib/locales/adminConfig.ts");
  const src = readFileSync(join(import.meta.dirname, "../../../packages/backend/src/editorial/models.ts"), "utf8");
  const backend = Object.fromEntries([...src.matchAll(/^ {2}(\w+): \{ label: "([^"]+)"/gm)].map((m) => [m[1]!, m[2]!]));
  assert.ok(Object.keys(backend).length >= 8, "read the backend capability table");
  assert.deepEqual(zh.models.capabilities, backend);
  assert.deepEqual(Object.keys(en.models.capabilities).sort(), Object.keys(backend).sort());
});
