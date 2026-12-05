// Magazine Today: three cards, expand/copy chrome, no score in the reading text, honest signed-out.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { MagazineToday } from "../app/features/magazine/today.ts";
import { cardRows, type MagazineIssuePayload, type TodayView } from "../app/features/magazine/view.ts";
import { includes, mount, stubFetch } from "./harness.ts";

const issuePayload: MagazineIssuePayload = {
  projects: [{ id: "p1", slug: "embodied", target: "具身智能" }],
  issue: {
    date: "2026-10-27",
    no: 12,
    fixedAt: "2026-10-27T00:00:00.000Z",
    hero: true,
    ready: true,
    items: [
      {
        id: "a1", position: 1, title_a: "标题甲", title_b: "续半", core_a: "核心价值一", core_b: "",
        summary: "展开后的摘要一", tag: "人形", source: "arXiv", url: "https://example.org/1",
        score: 91.5, project: { id: "p1", slug: "embodied", target: "具身智能" },
        publishedAt: "2026-10-26T12:00:00.000Z", listedAt: "2026-10-27T00:00:00.000Z",
        hasCopy: true, overBudget: false,
      },
      {
        id: "a2", position: 2, title_a: "标题乙", title_b: "", core_a: "核心价值二", core_b: "补一句",
        summary: "展开后的摘要二", tag: "操作", source: "TechCrunch", url: "https://example.org/2",
        score: 77, project: { id: "p1", slug: "embodied", target: "具身智能" },
        publishedAt: null, listedAt: "2026-10-27T00:10:00.000Z",
        hasCopy: true, overBudget: false,
      },
      {
        id: "a3", position: 3, title_a: "标题丙", title_b: "", core_a: "核心价值三", core_b: "",
        summary: "展开后的摘要三", tag: "模型", source: "The Decoder", url: "https://example.org/3",
        score: 88, project: { id: "p1", slug: "embodied", target: "具身智能" },
        publishedAt: "2026-10-27T01:00:00.000Z", listedAt: "2026-10-27T01:05:00.000Z",
        hasCopy: true, overBudget: false,
      },
    ],
  },
  opened: [],
  archive: [{ date: "2026-10-26", no: 11, titles: ["昨天"] }],
};

test("cardRows keep titles and cores and never surface the internal score", () => {
  const view: TodayView = {
    phase: "ready",
    day: "2026-10-27",
    projects: issuePayload.projects,
    issue: issuePayload.issue,
    opened: [],
    archive: issuePayload.archive ?? [],
  };
  const rows = cardRows(view, new Date("2026-10-27T08:00:00+08:00"));
  assert.equal(rows.length, 3);
  assert.equal(rows[0]!.title, "标题甲 续半");
  assert.equal(rows[0]!.core, "核心价值一");
  assert.equal(rows[1]!.core, "核心价值二 补一句");
  const dumped = JSON.stringify(rows);
  assert.ok(!/"score"\s*:/.test(dumped), "CardRow must not carry score");
  assert.ok(!dumped.includes("91.5") && !dumped.includes("77") && !dumped.includes("88"));
});

test("MagazineToday shows three cards without the internal scores; signed-out is honest", async () => {
  const stub = stubFetch((url) => {
    if (url === "/api/me/today") return { body: issuePayload };
    return { status: 404, body: {} };
  });
  const page = await mount();
  await page.render(createElement(MagazineToday, { fetchImpl: stub.fetch }));
  await page.render(createElement(MagazineToday, { fetchImpl: stub.fetch }));
  for (const text of ["标题甲", "续半", "核心价值一", "标题乙", "核心价值二", "标题丙", "往期"]) {
    assert.ok(includes(page.container, text), text);
  }
  const text = page.container.textContent ?? "";
  assert.ok(!text.includes("91.5") && !text.includes("91") && !/\b77\b/.test(text) && !/\b88\b/.test(text), text);
  await page.teardown();

  const out = stubFetch((url) => (url === "/api/me/today" ? { status: 401, body: {} } : { status: 404, body: {} }));
  const page2 = await mount();
  await page2.render(createElement(MagazineToday, { fetchImpl: out.fetch }));
  await page2.render(createElement(MagazineToday, { fetchImpl: out.fetch }));
  assert.ok(includes(page2.container, "挑出最值得知道的 3 件事"), page2.container.textContent);
  const hrefs = [...page2.container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
  assert.ok(hrefs.includes("/login") && hrefs.includes("/register"), "signed out: both doors are offered");
  await page2.teardown();
});

test("a corrected or retracted observation carries its ledger chip on the card, in both languages", async () => {
  const issue = {
    ...issuePayload.issue!,
    items: [
      { ...issuePayload.issue!.items[0]!, ledger: "corrected" as const },
      { ...issuePayload.issue!.items[1]!, ledger: "retracted-material" as const },
      { ...issuePayload.issue!.items[2]!, ledger: "current" as const },
    ],
  };
  const view: TodayView = { phase: "ready", day: "2026-10-27", projects: issuePayload.projects, issue, opened: [], archive: [] };
  const zhRows = cardRows(view, new Date("2026-10-27T08:00:00+08:00"));
  assert.deepEqual(zhRows.map((r) => r.ledger), ["来源已更正", "已撤回", ""]);
  const enRows = cardRows(view, new Date("2026-10-27T08:00:00+08:00"), "en");
  assert.deepEqual(enRows.map((r) => r.ledger), ["Corrected by the source", "Retracted", ""]);
  const page = await mount();
  await page.render(createElement(MagazineToday, { fetchImpl: stubFetch(() => ({ body: { ...issuePayload, issue } })).fetch }));
  await page.render(createElement(MagazineToday, { fetchImpl: stubFetch(() => ({ body: { ...issuePayload, issue } })).fetch }));
  assert.equal(page.container.querySelectorAll("[data-ledger]").length, 2, page.container.textContent);
  assert.ok(includes(page.container, "来源已更正") && includes(page.container, "已撤回"));
  await page.teardown();
});

test("a card's title and core read without a double gap after full-width punctuation", () => {
  const item = { id: "a", position: 1, title_a: "ζ0 框架：", title_b: "人形机器人双维预判", core_a: "联合预测视觉与关节轨迹，", core_b: " 人形控制成功率最高提 18.8。", summary: "提出 ζ0 框架， 将 VLA 策略转化", tag: "", source: "arXiv", url: "https://arxiv.org/abs/1", publishedAt: null, listedAt: "2026-11-25T00:00:00Z", score: null, project: { id: "p", slug: "p", target: "具身智能" } };
  const [row] = cardRows({ phase: "ready", day: "2026-11-25", projects: [{ id: "p", slug: "p", target: "具身智能" }], issue: { date: "2026-11-25", no: 1, items: [item] }, opened: [], archive: [], contentLang: "zh", footNote: "" } as never);
  assert.equal(row!.title, "ζ0 框架：人形机器人双维预判");
  assert.equal(row!.core, "联合预测视觉与关节轨迹，人形控制成功率最高提 18.8。");
  assert.equal(row!.summary, "提出 ζ0 框架，将 VLA 策略转化");
});

test("a long project name in the Today header wraps to at most two lines", () => {
  const css = readFileSync(new URL("../app/app.css", import.meta.url), "utf8");
  const proj = /\.mag-proj \{([^}]+)\}/.exec(css)?.[1] ?? "";
  assert.match(proj, /-webkit-line-clamp: 2/);
  assert.match(proj, /text-align: right/);
  assert.doesNotMatch(proj, /white-space: nowrap/);
  assert.doesNotMatch(proj, /text-overflow: ellipsis/);
  const issue = /\.mag-issue \{([^}]+)\}/.exec(css)?.[1] ?? "";
  assert.match(issue, /min-width: 0/);
  assert.match(issue, /max-width: 55%/);
});
