// Framework-agnostic reader client (@topka/client-core): no DOM, no React, no Taro.
// The host app injects an HTTP adapter (fetch, wx.request, Taro.request, a test fake)
// and a token store; this package adds the bearer header, stores the mini-program
// session token, and turns wire payloads into typed results and score-free view
// models. Internal selection scores exist on the wire (see IssueItem.score) but
// are never copied into a view model — the web cards enforce the same rule in
// apps/web/app/features/magazine/view.ts, and nothing here may display them.
//
// Wire shapes mirror the backend:
//   GET  /api/me/today          -> UserIssuePayload (TodayIssue)
//   GET  /api/me/issues         -> { archive, issueCount }
//   GET  /api/me/issues/:date   -> { issue }
//   GET  /api/projects          -> { projects }
//   POST /api/projects          -> { project }
//   GET  /api/me/chat           -> { messages }
//   POST /api/me/chat           -> { reply, status, card, turnId, ... }
//   POST /api/me/chat/confirm|cancel { proposalId }
//   POST /api/me/chat/delete-proposal { projectId }  (deleteProposal takes the project id)
//   POST /api/me/issues/read    { articleId }        (markRead)
//   GET  /api/auth/me           -> { user }          (me)
//   GET  /api/auth/wechat-mp    -> { enabled, registrationOpen, reminderTemplateId }
//   POST /api/auth/wechat-mp    -> signed_in | needs_binding
//   POST /api/me/wechat-bind-code, GET|POST /api/me/reminders

/** Where the bearer session token lives. The host chooses (Taro storage, localStorage, memory). */
export interface TokenStore {
  get(): Promise<string | null> | string | null;
  set(token: string): Promise<void> | void;
  clear(): Promise<void> | void;
}

/** The host's HTTP transport. `data` is the parsed JSON body (or whatever the host parsed). */
export interface HttpAdapter {
  request(req: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: unknown;
  }): Promise<{ status: number; data: unknown }>;
}

/** A persisted token already in hand (tests, H5 demo). Hosts normally use storage instead. */
export function createMemoryTokenStore(initial: string | null = null): TokenStore {
  let token: string | null = initial;
  return {
    get: () => token,
    set: (next) => {
      token = next;
    },
    clear: () => {
      token = null;
    },
  };
}

/** A non-2xx answer, normalised from problem+json (`detail`/`code`) or any other error body. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
  constructor(status: number, code: string, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

// --- Wire types (mirroring the backend; fields optional where clients must not depend on them) ---

export interface IssueItem {
  id: string;
  position?: number;
  title_a?: string;
  title_b?: string;
  core_a?: string;
  core_b?: string;
  summary?: string;
  tag?: string;
  source?: string;
  url?: string;
  /** Internal selection score. Present on the wire; never render it (see toIssueView). */
  score?: number | null;
  project?: { id: string; slug: string; target: string };
  publishedAt?: string | null;
  listedAt?: string;
  hasCopy?: boolean;
  overBudget?: boolean;
  ledger?: string;
  withdrawal?: unknown;
  /** Fallbacks some payloads carry instead of the two card halves. */
  title?: string;
}

export interface IssueDetail {
  date: string;
  no?: number | null;
  fixedAt?: string;
  hero?: boolean;
  ready?: boolean;
  items: IssueItem[];
}

/** One past issue in the archive list (GET /api/me/issues). */
export interface IssueSummary {
  date: string;
  no: number;
  titles: string[];
}

/** GET /api/me/today. `issue` is today's fixed issue (or the latest earlier one), null when none yet. */
export interface TodayIssue {
  schemaVersion?: number;
  kind?: string;
  user?: { id: string };
  projects: Array<{ id: string; slug: string; target: string }>;
  generatedAt?: string;
  nextAt?: string;
  issueCount?: number;
  issue: IssueDetail | null;
  opened?: string[];
  archive?: IssueSummary[];
}

/** A tracked project (GET /api/projects; POST /api/projects returns the same shape minus ownerId). */
export interface Project {
  id: string;
  slug: string;
  ownerId?: string;
  target: string;
  purpose: string;
  focus?: string;
  exclusions?: string;
  sourceCount?: number;
  currentRevision?: number;
  status: string;
  createdAt?: string;
}

export interface IntakeSummary {
  ask?: string;
  problem?: string;
  facts?: string[];
  assumptions?: string[];
  variables?: string[];
  question?: string;
}

export interface IntakeBrief extends IntakeSummary {
  judgement?: string;
  reasons?: string[];
  next?: string;
}

export interface ProposalPayload {
  target: string;
  purpose: string;
  focus: string;
  exclusions: string;
  sourceIds: string[];
  intake?: IntakeBrief;
}

export interface ProposalCard {
  id: string;
  kind: "create" | "update" | "delete";
  projectId: string | null;
  before: { target: string; purpose: string; focus: string; exclusions: string; sources: number } | null;
  payload: ProposalPayload | null;
  sources: { collecting: Array<{ id: string; name: string }>; pending: Array<{ id: string; name: string }> };
  warning: string | null;
  createdAt: string | null;
  status: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  clientId?: string;
  createdAt: number;
  turnStatus?: string;
  replyTo?: string;
  card?: ProposalCard | null;
  kind?: "question" | "confirm" | "card" | "note";
  chips?: string[];
  intake?: IntakeSummary;
  step?: number;
}

/** POST /api/me/chat's own answer (the appended assistant turn). */
export interface ChatSendResult {
  reply: string;
  status: string;
  card: ProposalCard | null;
  turnId?: number;
  kind?: ChatMessage["kind"];
  chips?: string[];
  intake?: IntakeSummary;
  step?: number;
}

export interface ProposalDecision {
  ok: boolean;
  kind?: ProposalCard["kind"];
  projectId?: string | null;
  state?: string;
  message: string;
  proposalId: string;
}

export interface WechatStatus {
  enabled: boolean;
  registrationOpen: boolean;
  reminderTemplateId: string | null;
}

export type WechatLoginResult =
  | { status: "signed_in"; token: string; created: boolean }
  | { status: "needs_binding"; registrationOpen: boolean };

export interface BindCodeResult {
  code: string;
  expiresAt: string;
  bound: boolean;
}

export interface RemindersResult {
  pending: number;
  templateId: string | null;
  bound: boolean;
}

export interface ReminderGrantResult {
  added: number;
  pending: number;
}

export interface CreateProjectInput {
  target: string;
  purpose: string;
  sourceIds?: string[];
}

export interface TopkaClient {
  me(): Promise<{ user: { id: string; email?: string; displayName?: string | null; locale?: string; timezone?: string } }>;
  markRead(articleId: string): Promise<{ ok: true }>;
  wechatStatus(): Promise<WechatStatus>;
  wechatLogin(input: { code: string; bindCode?: string; createAccount?: boolean }): Promise<WechatLoginResult>;
  logout(): Promise<{ ok: true }>;
  today(): Promise<TodayIssue>;
  pastIssues(): Promise<{ archive: IssueSummary[]; issueCount: number }>;
  issue(date: string): Promise<{ issue: IssueDetail }>;
  projects(): Promise<{ projects: Project[] }>;
  project(id: string): Promise<{ project: Project }>;
  createProject(input: CreateProjectInput): Promise<{ project: Project }>;
  chat(): Promise<{ messages: ChatMessage[] }>;
  sendChat(text: string, clientId?: string): Promise<ChatSendResult>;
  confirmProposal(id: string): Promise<ProposalDecision>;
  cancelProposal(id: string): Promise<ProposalDecision>;
  /** Proposes deleting a project: `id` is the project id (the endpoint answers { card }). */
  deleteProposal(id: string): Promise<{ card: ProposalCard }>;
  bindCode(): Promise<BindCodeResult>;
  reminders(): Promise<RemindersResult>;
  recordReminderGrants(ids: string[]): Promise<ReminderGrantResult>;
}

function problemOf(data: unknown, status: number): ApiError {
  const body = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  const detail =
    (typeof body.detail === "string" && body.detail) ||
    (typeof body.message === "string" && body.message) ||
    `Request failed (${status}).`;
  const code =
    (typeof body.code === "string" && body.code) ||
    (typeof body.error === "string" && body.error) ||
    `http_${status}`;
  return new ApiError(status, code, detail);
}

/**
 * The reader client. `baseUrl` is the site origin ("" on same-origin H5); the bearer
 * token from `tokens` rides on every request when present, and a successful WeChat
 * login stores its token there. Every non-2xx answer throws ApiError.
 */
export function createClient(opts: { baseUrl: string; http: HttpAdapter; tokens: TokenStore }): TopkaClient {
  const base = String(opts.baseUrl ?? "").replace(/\/$/, "");

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    const token = await opts.tokens.get();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await opts.http.request({
      url: base + path,
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
    });
    if (res.status < 200 || res.status >= 300) throw problemOf(res.data, res.status);
    return res.data as T;
  }

  return {
    me: () =>
      call<{ user: { id: string; email?: string; displayName?: string | null; locale?: string; timezone?: string } }>(
        "GET",
        "/api/auth/me",
      ),
    markRead: (articleId) => call<{ ok: true }>("POST", "/api/me/issues/read", { articleId }),

    wechatStatus: () => call<WechatStatus>("GET", "/api/auth/wechat-mp"),

    async wechatLogin(input) {
      const out = await call<WechatLoginResult>("POST", "/api/auth/wechat-mp", {
        code: input.code,
        ...(input.bindCode ? { bindCode: input.bindCode } : {}),
        ...(input.createAccount ? { createAccount: true } : {}),
      });
      if (out.status === "signed_in" && typeof out.token === "string" && out.token) {
        await opts.tokens.set(out.token);
      }
      return out;
    },

    async logout() {
      // The local token goes whatever the server answers: a signed-out reader is signed out.
      try {
        return await call<{ ok: true }>("POST", "/api/auth/wechat-mp/logout");
      } finally {
        await opts.tokens.clear();
      }
    },

    today: () => call<TodayIssue>("GET", "/api/me/today"),
    pastIssues: () => call<{ archive: IssueSummary[]; issueCount: number }>("GET", "/api/me/issues"),
    issue: (date) => call<{ issue: IssueDetail }>("GET", `/api/me/issues/${encodeURIComponent(date)}`),
    projects: () => call<{ projects: Project[] }>("GET", "/api/projects"),
    project: (id) => call<{ project: Project }>("GET", `/api/projects/${encodeURIComponent(id)}`),
    createProject: (input) =>
      call<{ project: Project }>("POST", "/api/projects", {
        target: input.target,
        purpose: input.purpose,
        ...(input.sourceIds ? { sourceIds: input.sourceIds } : {}),
      }),
    chat: () => call<{ messages: ChatMessage[] }>("GET", "/api/me/chat"),
    sendChat: (text, clientId) =>
      call<ChatSendResult>("POST", "/api/me/chat", { text, ...(clientId ? { clientId } : {}) }),
    confirmProposal: (id) => call<ProposalDecision>("POST", "/api/me/chat/confirm", { proposalId: id }),
    cancelProposal: (id) => call<ProposalDecision>("POST", "/api/me/chat/cancel", { proposalId: id }),
    deleteProposal: (id) => call<{ card: ProposalCard }>("POST", "/api/me/chat/delete-proposal", { projectId: id }),
    bindCode: () => call<BindCodeResult>("POST", "/api/me/wechat-bind-code"),
    reminders: () => call<RemindersResult>("GET", "/api/me/reminders"),
    recordReminderGrants: (ids) => call<ReminderGrantResult>("POST", "/api/me/reminders", { templateIds: ids }),
  };
}

// --- View models (score-free by construction: only whitelisted reader fields are copied) ---

/** One card as a phone shows it: title, one-line core, summary, source, original link. No score. */
export interface IssueItemView {
  id: string;
  position?: number;
  title: string;
  /** The two title halves, each on its own line in the magazine list. */
  titleA?: string;
  titleB?: string;
  /** The one-line "意味着什么" under the title (core_a + core_b); the list's one-line summary. */
  core?: string;
  coreA?: string;
  coreB?: string;
  /** The card's summary paragraph; falls back to the core line when there is none. */
  summary?: string;
  sourceName?: string;
  originalUrl?: string;
  /** Hostname of `originalUrl` with any leading `www.` stripped (the expanded pane's source line). */
  host?: string;
  tag?: string;
  projectTarget?: string;
  publishedAt?: string | null;
  /** Whether the reader has opened this item (from the `opened` set passed to toIssueView). */
  read: boolean;
}

export interface IssueView {
  date: string;
  no?: number | null;
  items: IssueItemView[];
}

const FULL_WIDTH = "，。：；、！？（）【】「」『』《》〈〉“”‘’…—～·";
const NO_GAP_AFTER = new RegExp(`[${FULL_WIDTH}(\\[]$`);
const NO_GAP_BEFORE = new RegExp(`^[${FULL_WIDTH},.:;!?)\\]]`);
const SPACE_AROUND = new RegExp(`\\s*([${FULL_WIDTH}])\\s*`, "g");

/** One field of card copy: whitespace to one space, none next to full-width punctuation, trimmed.
 *  Mirrors @topka/contracts/card-text so hosts need no second implementation. */
export function tidyCopy(s: string | null | undefined): string {
  return String(s ?? "").replace(/\s+/g, " ").replace(SPACE_AROUND, "$1").trim();
}

/** Two card-copy halves as one line (mirrors @topka/contracts/card-text). */
export function joinHalves(a: string | null | undefined, b: string | null | undefined): string {
  const x = tidyCopy(a);
  const y = tidyCopy(b);
  if (!x || !y) return x || y;
  const gap = !NO_GAP_AFTER.test(x) && !NO_GAP_BEFORE.test(y);
  return gap ? `${x} ${y}` : `${x}${y}`;
}

/** The hostname a reader sees under an expanded card: from the original URL, `www.` stripped. */
function hostOfUrl(url: string | null | undefined): string | undefined {
  const raw = String(url ?? "").trim();
  if (!raw) return undefined;
  try {
    const host = new URL(raw).hostname.replace(/^www\./i, "");
    if (host) return host;
  } catch {
    // Fall through to the scheme regex below (mirrors the web magazine's hostOf).
  }
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i.exec(raw);
  const host = m?.[1]?.replace(/^www\./i, "").toLowerCase();
  return host || undefined;
}

function itemView(item: IssueItem, opened?: ReadonlySet<string>): IssueItemView {
  const titleA0 = tidyCopy(item.title_a) || undefined;
  const titleB0 = tidyCopy(item.title_b) || undefined;
  const title = joinHalves(item.title_a, item.title_b) || tidyCopy(item.title);
  const titleA = titleA0 ?? (titleB0 ? undefined : tidyCopy(item.title) || undefined);
  const coreA = tidyCopy(item.core_a) || undefined;
  const coreB = tidyCopy(item.core_b) || undefined;
  const core = joinHalves(item.core_a, item.core_b) || undefined;
  const summary = tidyCopy(item.summary) || core;
  const host = hostOfUrl(item.url);
  const view: IssueItemView = {
    id: item.id,
    ...(item.position !== undefined ? { position: item.position } : {}),
    title,
    ...(titleA ? { titleA } : {}),
    ...(titleB0 ? { titleB: titleB0 } : {}),
    ...(core ? { core } : {}),
    ...(coreA ? { coreA } : {}),
    ...(coreB ? { coreB } : {}),
    ...(summary ? { summary } : {}),
    ...(item.source ? { sourceName: item.source } : {}),
    ...(item.url ? { originalUrl: item.url } : {}),
    ...(host ? { host } : {}),
    ...(item.tag ? { tag: item.tag } : {}),
    ...(item.project?.target ? { projectTarget: item.project.target } : {}),
    publishedAt: item.publishedAt ?? item.listedAt ?? null,
    read: opened ? opened.has(item.id) : false,
  };
  return view;
}

/**
 * An issue as the reader sees it, from any of the shapes the reader endpoints return:
 * the issue itself, the /api/me/today payload, or its { issue } wrapper.
 * Only reader fields are copied — `score` and the other internal fields never reach the view.
 */
export function toIssueView(
  input: IssueDetail | TodayIssue | { issue: IssueDetail | null } | null | undefined,
  opened?: Set<string> | string[],
): IssueView {
  const issue: IssueDetail | null | undefined =
    input && typeof input === "object" && "issue" in input
      ? (input as { issue: IssueDetail | null }).issue
      : (input as IssueDetail | null | undefined);
  if (!issue) return { date: "", items: [] };
  // Read marks: the caller's `opened` wins, unioned with any `opened` the payload itself carries
  // (GET /api/me/today answers it) so a payload passed straight in keeps its read state.
  const readSet = new Set<string>();
  const payloadOpened =
    input && typeof input === "object" && "opened" in input ? (input as { opened?: string[] }).opened : undefined;
  for (const id of payloadOpened ?? []) readSet.add(id);
  for (const id of opened ?? []) readSet.add(id);
  return {
    date: issue.date ?? "",
    ...(issue.no !== undefined ? { no: issue.no } : {}),
    items: (issue.items ?? []).map((item) => itemView(item, readSet)),
  };
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/** "2026-12-29" (or an ISO instant / Date) as "12月29日 周二". Unparseable input is returned unchanged. */
export function formatDateLabel(input: string | Date): string {
  const d = input instanceof Date ? input : new Date(typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input) ? `${input}T00:00:00Z` : input);
  if (Number.isNaN(d.getTime())) return String(input);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${WEEKDAYS[d.getUTCDay()] ?? ""}`.trim();
}

const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A YYYY-MM-DD day (or an ISO instant) in UTC. Null when unparseable. */
function parseDayUtc(input: string | null | undefined): Date | null {
  const raw = String(input ?? "").trim();
  if (!raw) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00Z` : raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isEnglish(locale?: string): boolean {
  return String(locale ?? "").toLowerCase().startsWith("en");
}

/**
 * The magazine masthead for an issue day: `2026-12-29` as `{ date: "12.29", weekday: "周二" }`
 * (or `{ date: "12.29", weekday: "Tue" }` for `en`). Unparseable input gives empty parts.
 */
export function formatIssueMastheadDate(isoDate: string, locale?: string): { date: string; weekday: string } {
  const d = parseDayUtc(isoDate);
  if (!d) return { date: "", weekday: "" };
  const pad = (n: number) => String(n).padStart(2, "0");
  const weekdays = isEnglish(locale) ? WEEKDAYS_EN : WEEKDAYS;
  return {
    date: `${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())}`,
    weekday: weekdays[d.getUTCDay()] ?? "",
  };
}

/**
 * An item's meta-line date against its issue's day: the same calendar day reads `今天` / `Today`,
 * any other day its own `12月28日` / `Dec 28`. A missing or unparseable instant reads as "".
 */
export function formatRelativeItemDate(
  iso: string | null | undefined,
  issueDate: string,
  locale?: string,
): string {
  const d = parseDayUtc(iso);
  if (!d) return "";
  const issue = parseDayUtc(issueDate);
  const en = isEnglish(locale);
  if (
    issue &&
    d.getUTCFullYear() === issue.getUTCFullYear() &&
    d.getUTCMonth() === issue.getUTCMonth() &&
    d.getUTCDate() === issue.getUTCDate()
  ) {
    return en ? "Today" : "今天";
  }
  return en ? `${MONTHS_EN[d.getUTCMonth()]} ${d.getUTCDate()}` : `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

/** The text a "复制原文链接" button puts on the clipboard for this item: the original URL itself. */
export function originalLinkAction(url: string | null | undefined): string {
  return String(url ?? "").trim();
}
