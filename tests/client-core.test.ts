// client-core contract: bearer header, ApiError normalisation, score-free view
// models, and the needs_binding passthrough. A fake HttpAdapter stands in for
// fetch/wx.request — no network, no DOM, no framework.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ApiError,
  createClient,
  createMemoryTokenStore,
  formatDateLabel,
  formatIssueMastheadDate,
  formatRelativeItemDate,
  originalLinkAction,
  toIssueView,
  type HttpAdapter,
  type IssueDetail,
} from "../packages/client-core/src/index.ts";

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
}

/** A transport that records requests and answers from a script keyed by "METHOD path". */
function fakeHttp(script: Record<string, { status: number; data: unknown }>, seen: Seen[]): HttpAdapter {
  return {
    async request(req) {
      seen.push(req);
      const key = `${req.method} ${new URL(req.url, "https://host.test").pathname}`;
      const hit = script[key];
      assert.ok(hit, `unexpected request ${key}`);
      return hit;
    },
  };
}

const TODAY = {
  schemaVersion: 3,
  kind: "user-issue",
  user: { id: "u1" },
  projects: [],
  issue: {
    date: "2026-12-29",
    no: 7,
    fixedAt: "2026-12-29T00:00:00.000Z",
    hero: false,
    ready: true,
    items: [
      {
        id: "a1",
        position: 1,
        title_a: "标题上半",
        title_b: "：下半",
        core_a: "一句看点",
        core_b: "两句看点",
        summary: "摘要正文。",
        tag: "芯片",
        source: "示例来源",
        url: "https://example.com/a1",
        score: 91,
        project: { id: "p1", slug: "p1", target: "示例项目" },
        publishedAt: "2026-12-28T01:00:00.000Z",
        listedAt: "2026-12-28T02:00:00.000Z",
        hasCopy: true,
        overBudget: false,
        ledger: "current",
        withdrawal: null,
      },
    ],
  },
  opened: [],
  archive: [],
};

test("bearer header is sent when a token is stored, and omitted when signed out", async () => {
  const seen: Seen[] = [];
  const tokens = createMemoryTokenStore("tok-abc");
  const client = createClient({
    baseUrl: "https://api.example.com/",
    http: fakeHttp({ "GET /api/me/today": { status: 200, data: TODAY } }, seen),
    tokens,
  });
  await client.today();
  assert.equal(seen[0]!.url, "https://api.example.com/api/me/today");
  assert.equal(seen[0]!.headers.Authorization, "Bearer tok-abc");

  const signedOut = createClient({
    baseUrl: "",
    http: fakeHttp({ "GET /api/me/today": { status: 200, data: TODAY } }, seen),
    tokens: createMemoryTokenStore(),
  });
  await signedOut.today();
  assert.equal(seen[1]!.headers.Authorization, undefined);
});

test("401 problem+json becomes ApiError { status, code, detail }", async () => {
  const client = createClient({
    baseUrl: "",
    http: fakeHttp(
      { "GET /api/me/today": { status: 401, data: { type: "about:blank", title: "Unauthorized", status: 401, code: "unauthorized", detail: "请先登录。" } } },
      [],
    ),
    tokens: createMemoryTokenStore(),
  });
  await assert.rejects(client.today(), (e: unknown) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.status, 401);
    assert.equal(e.code, "unauthorized");
    assert.equal(e.detail, "请先登录。");
    assert.equal(e.message, "请先登录。");
    return true;
  });
});

test("view model drops every score field", () => {
  const view = toIssueView(TODAY as unknown as IssueDetail);
  assert.equal(view.date, "2026-12-29");
  assert.equal(view.no, 7);
  assert.equal(view.items.length, 1);
  const item = view.items[0]!;
  assert.equal(item.id, "a1");
  assert.equal(item.title, "标题上半：下半");
  assert.equal(item.core, "一句看点 两句看点");
  assert.equal(item.summary, "摘要正文。");
  assert.equal(item.sourceName, "示例来源");
  assert.equal(item.originalUrl, "https://example.com/a1");
  assert.equal(item.publishedAt, "2026-12-28T01:00:00.000Z");
  assert.equal("score" in item, false);
  assert.equal(JSON.stringify(view).includes("91"), false);

  // The /api/me/today payload and its { issue } wrapper map the same way.
  const fromToday = toIssueView(TODAY as never);
  assert.deepEqual(fromToday, view);
});

test("needs_binding passes through untouched and stores no token", async () => {
  const seen: Seen[] = [];
  const tokens = createMemoryTokenStore();
  const client = createClient({
    baseUrl: "",
    http: fakeHttp(
      { "POST /api/auth/wechat-mp": { status: 200, data: { status: "needs_binding", registrationOpen: true } } },
      seen,
    ),
    tokens,
  });
  const out = await client.wechatLogin({ code: "wx-code" });
  assert.deepEqual(out, { status: "needs_binding", registrationOpen: true });
  assert.equal(await tokens.get(), null);
  assert.deepEqual(seen[0]!.body, { code: "wx-code" });
});

test("signed_in stores the token; logout clears it even when the call fails", async () => {
  const seen: Seen[] = [];
  const tokens = createMemoryTokenStore();
  const client = createClient({
    baseUrl: "",
    http: fakeHttp(
      {
        "POST /api/auth/wechat-mp": { status: 200, data: { status: "signed_in", token: "tok-9", created: false } },
        "POST /api/auth/wechat-mp/logout": { status: 200, data: { ok: true } },
      },
      seen,
    ),
    tokens,
  });
  const out = await client.wechatLogin({ code: "c", bindCode: "ABCD-EFGH", createAccount: true });
  assert.equal(out.status, "signed_in");
  assert.equal(await tokens.get(), "tok-9");
  assert.deepEqual(seen[0]!.body, { code: "c", bindCode: "ABCD-EFGH", createAccount: true });
  await client.logout();
  assert.equal(seen[1]!.headers.Authorization, "Bearer tok-9");
  assert.equal(await tokens.get(), null);

  const failing = createClient({
    baseUrl: "",
    http: fakeHttp(
      { "POST /api/auth/wechat-mp/logout": { status: 502, data: { detail: "微信登录暂时不可用，请稍后再试。" } } },
      [],
    ),
    tokens: createMemoryTokenStore("tok-x"),
  });
  await assert.rejects(failing.logout(), ApiError);
});

test("chat, reminders and project calls hit the reader endpoints", async () => {
  const seen: Seen[] = [];
  const tokens = createMemoryTokenStore();
  const client = createClient({
    baseUrl: "",
    http: fakeHttp(
      {
        "POST /api/me/chat": { status: 200, data: { reply: "好的", status: "done", card: null, turnId: 3 } },
        "POST /api/me/chat/confirm": { status: 200, data: { ok: true, kind: "create", projectId: "p1", message: "建好了", proposalId: "id-1" } },
        "POST /api/me/chat/delete-proposal": { status: 200, data: { card: { id: "id-2", kind: "delete" } } },
        "GET /api/me/reminders": { status: 200, data: { pending: 2, templateId: "tmpl-1", bound: true } },
        "POST /api/me/reminders": { status: 200, data: { added: 1, pending: 3 } },
        "POST /api/projects": { status: 201, data: { project: { id: "p1", slug: "p1", target: "对象", purpose: "目的", status: "active", currentRevision: 1 } } },
        "GET /api/me/issues/2026-12-28": { status: 200, data: { issue: { date: "2026-12-28", no: 6, items: [] } } },
      },
      seen,
    ),
    tokens,
  });
  const sent = await client.sendChat("想跟踪芯片");
  assert.equal(sent.reply, "好的");
  assert.deepEqual(seen[0]!.body, { text: "想跟踪芯片" });

  const confirmed = await client.confirmProposal("id-1");
  assert.equal(confirmed.ok, true);
  assert.deepEqual(seen[1]!.body, { proposalId: "id-1" });

  const del = await client.deleteProposal("p1");
  assert.equal(del.card.id, "id-2");
  assert.deepEqual(seen[2]!.body, { projectId: "p1" });

  assert.equal((await client.reminders()).pending, 2);
  assert.equal((await client.recordReminderGrants(["tmpl-1"])).added, 1);
  assert.deepEqual(seen.at(-1)!.body, { templateIds: ["tmpl-1"] });

  const made = await client.createProject({ target: "对象", purpose: "目的" });
  assert.equal(made.project.id, "p1");
  assert.equal((await client.issue("2026-12-28")).issue.no, 6);
});

test("formatDateLabel and originalLinkAction", () => {
  // 2026-12-29 is a Tuesday.
  assert.equal(formatDateLabel("2026-12-29"), "12月29日 周二");
  assert.equal(formatDateLabel("not-a-date"), "not-a-date");
  assert.equal(originalLinkAction(" https://example.com/x "), "https://example.com/x");
  assert.equal(originalLinkAction(null), "");
  assert.equal(originalLinkAction(undefined), "");
});

test("markRead posts the article id and me reads the signed-in user", async () => {
  const seen: Seen[] = [];
  const client = createClient({
    baseUrl: "",
    http: fakeHttp(
      {
        "POST /api/me/issues/read": { status: 200, data: { ok: true } },
        "GET /api/auth/me": {
          status: 200,
          data: { user: { id: "u1", email: "reader@example.com", displayName: "示例读者", locale: "en", timezone: "Asia/Shanghai" } },
        },
      },
      seen,
    ),
    tokens: createMemoryTokenStore("tok-abc"),
  });
  assert.deepEqual(await client.markRead("a1"), { ok: true });
  assert.deepEqual(seen[0]!.body, { articleId: "a1" });
  assert.equal(seen[0]!.method, "POST");

  const me = await client.me();
  assert.equal(me.user.id, "u1");
  assert.equal(me.user.email, "reader@example.com");
  assert.equal(me.user.locale, "en");
  assert.equal(seen[1]!.method, "GET");
});

test("view carries both halves, host, tag and read state (and stays score-free)", () => {
  const item = toIssueView(TODAY as unknown as IssueDetail).items[0]!;
  assert.equal(item.position, 1);
  assert.equal(item.titleA, "标题上半");
  assert.equal(item.titleB, "：下半");
  assert.equal(item.coreA, "一句看点");
  assert.equal(item.coreB, "两句看点");
  assert.equal(item.tag, "芯片");
  assert.equal(item.host, "example.com");
  assert.equal(item.read, false);
  assert.equal("score" in item, false);

  // opened accepts an array or a Set and marks only those items read.
  assert.equal(toIssueView(TODAY as never, ["a1"]).items[0]!.read, true);
  assert.equal(toIssueView(TODAY as never, new Set(["other"])).items[0]!.read, false);
  assert.equal(toIssueView(TODAY as never, new Set(["a1"])).items[0]!.read, true);

  // A payload carrying `opened` keeps its read state without a second argument.
  const withOpened = { ...TODAY, opened: ["a1"] };
  assert.equal(toIssueView(withOpened as never).items[0]!.read, true);

  // Host: leading www. is stripped; a missing or unparseable URL has no host.
  const custom = {
    date: "2026-12-29",
    no: 8,
    items: [
      { id: "w1", position: 1, title_a: "甲", title_b: "乙", url: "https://www.example.org/x?y=1" },
      { id: "w2", position: 2, title: "只有标题" },
      { id: "w3", position: 3, title_a: "丙", url: "not a url" },
    ],
  } as unknown as IssueDetail;
  const rows = toIssueView(custom).items;
  assert.equal(rows[0]!.host, "example.org");
  assert.equal(rows[0]!.titleA, "甲");
  assert.equal(rows[0]!.titleB, "乙");
  assert.equal(rows[1]!.host, undefined);
  assert.equal(rows[1]!.title, "只有标题");
  assert.equal(rows[1]!.titleA, "只有标题");
  assert.ok(rows[2]!.host === undefined);
});

test("formatIssueMastheadDate and formatRelativeItemDate (zh and en)", () => {
  // 2026-12-29 is a Tuesday; 2026-12-28 is the day before.
  assert.deepEqual(formatIssueMastheadDate("2026-12-29"), { date: "12.29", weekday: "周二" });
  assert.deepEqual(formatIssueMastheadDate("2026-12-29", "en"), { date: "12.29", weekday: "Tue" });
  assert.deepEqual(formatIssueMastheadDate("2026-01-05"), { date: "01.05", weekday: "周一" });
  assert.deepEqual(formatIssueMastheadDate(""), { date: "", weekday: "" });

  assert.equal(formatRelativeItemDate("2026-12-29T01:00:00.000Z", "2026-12-29"), "今天");
  assert.equal(formatRelativeItemDate("2026-12-29", "2026-12-29"), "今天");
  assert.equal(formatRelativeItemDate("2026-12-28T01:00:00.000Z", "2026-12-29"), "12月28日");
  assert.equal(formatRelativeItemDate("2026-12-29T01:00:00.000Z", "2026-12-29", "en"), "Today");
  assert.equal(formatRelativeItemDate("2026-12-28T01:00:00.000Z", "2026-12-29", "en"), "Dec 28");
  assert.equal(formatRelativeItemDate(null, "2026-12-29"), "");
  assert.equal(formatRelativeItemDate(undefined, "2026-12-29", "en"), "");
  assert.equal(formatRelativeItemDate("not-a-date", "2026-12-29"), "");
});
