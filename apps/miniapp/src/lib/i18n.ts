// Bilingual UI strings for the mini-program (zh-CN default, en when the reader's
// account says so). The server locale wins via api.me(); on H5 an unauthenticated
// visitor falls back to the browser language. Hosts pass the locale to the
// client-core date helpers, which format masthead and relative dates.
import { useEffect, useState } from "react";
import { api } from "./client";

export type UiLocale = "zh-CN" | "en";

export const zh = {
  navToday: "今日",
  navChat: "对话",
  disclaimer: "AI 生成摘要，以原文为准",
  unknownSource: "来源未知",
  projectsCount: (n: number) => `${n} 个项目`,
  loadingToday: "正在翻今天的这一期……",
  loadingIssue: "正在翻这一期……",
  loadingArchive: "正在翻往期……",
  failedTitle: "这一期暂时打不开，请稍后再试。",
  retry: "再试一次",
  firstTitle: "你想跟踪什么？",
  firstSub: "说一个方向，每天早上 8:00 给你 3 件最该知道的事。",
  goChat: "去对话里说",
  preparingTitle: "第一期正在准备",
  preparingText: (label: string) =>
    label
      ? `「${label}」有了新进展就会出现在这里，之后每天早上 8:00 更新。`
      : "有了新进展就会出现在这里，之后每天早上 8:00 更新。",
  zeroTitle: "今天没有值得打扰你的",
  zeroSub: "关注的来源里没有达到重要更新条件的新内容。明早 8:00 更新。",
  updateEveryMorning: "明早 8:00 更新",
  remindMe: "提醒我",
  reminderSet: "已设提醒",
  remindOk: "明早提醒已订上",
  remindDeclined: "没有订上提醒，下次也可以再试",
  remindH5: "提醒功能在微信小程序中可用",
  archive: "往期",
  archiveCount: (n: number) => `共 ${n} 期`,
  archiveEmpty: "还没有往期",
  archiveEmptyCta: "看今天的",
  issueFooter: (monthDay: string) => `这是 ${monthDay} 的一期`,
  backToday: "回到今天",
  issueMissingTitle: "这期找不到了",
  issueZeroTitle: "这天没有值得打扰你的",
  summaryLabel: "讲了什么 · AI 摘要",
  summaryPending: "摘要还在路上，先看原文出处。",
  copyLink: "复制原文链接",
  copied: "已复制 ✓",
  copiedToast: "已复制原文链接",
  muteTopic: (tag: string) => `不想再看到「${tag}」这类`,
  mutePrefill: (tag: string) => `不想再看到「${tag}」这类内容`,
  collapse: "收起",
  signedOutLead: "每天早上 8:00，从你关心的方向里挑出最值得知道的 3 件事。",
  wechatDisabled: "这个实例没有开启微信小程序登录，请在网页版登录使用。",
  wechatLogin: "微信登录",
  bindHint: "这个微信还没有绑定账号。用网页版生成的绑定码绑到已有账号，或新建一个账号。",
  bindCodePlaceholder: "输入绑定码，如 ABCD-EFGH",
  bindSubmit: "绑定已有账号",
  createAccount: "创建新账号",
  tokenHint: "把网页版的登录令牌粘贴到这里。同域打开时，网页登录的 cookie 也能直接用。",
  tokenPlaceholder: "登录令牌",
  tokenSubmit: "用令牌登录",
  tokenBadToast: "令牌不能用",
  bindPageTitle: "绑定 Topka 账号",
  bindPageSub: "输入一次性绑定码。绑定后，这个微信就能看到你的「今日」和对话里的项目。",
  bindCodeShortPlaceholder: "8 位绑定码",
  bindButton: "绑定",
  bindingBusy: "正在绑定……",
  signedOutToast: "已退出登录",
  chatPlaceholder: "说说你想跟踪什么…",
  send: "发送",
  thinking: "正在想……",
  chatHint: "说一句想跟踪或想弄清楚什么，例如「帮我跟踪人形机器人」。我会问几个问题，帮你把问题问准，确认后才会创建。",
  chatFailed: "这次没能答复，请稍后再试。",
  cardFailed: "这张卡片没处理成，再试一次。",
  chatLoadFailed: "对话暂时打不开，请稍后再试。",
  projectsLoadFailed: "项目暂时打不开，请稍后再试。",
  projectsButton: (n: number) => `我的项目（${n}）`,
  projectsTitle: "我的项目",
  projectsCountSheet: (n: number) => `${n} 个`,
  noProjects: "还没有项目。直接说想跟踪什么就行。",
  focusLabel: "关注",
  exclusionsLabel: "排除",
  focusDefault: "没有特别指定",
  none: "无",
  sourcesCount: (n: number) => `${n} 个信源`,
  createdOn: (monthDay: string) => `${monthDay}创建`,
  deleteProject: "删除",
  sheetTip: "点一个项目，输入框会填上「修改…：」，接着说怎么改。",
  signOut: "退出登录",
  editPrefill: (target: string) => `修改 ${target}：`,
  listJoin: "；",
  other: "其他",
  intakeHow: "我是怎么整理的",
  kAsk: "你最初说",
  kProblem: "真正的问题",
  kFacts: "已确认",
  kAssumptions: "待验证",
  kVariables: "关键变量",
  kObject: "对象",
  kTarget: "目标",
  kFocus: "关注重点",
  kExclude: "排除",
  kSources: "信源",
  kTrack: "跟踪什么",
  kJudgement: "判断",
  kReasons: "理由",
  kNext: "下一步",
  kCreated: "创建于",
  expandAll: "展开全部",
  cardCreateTitle: "新建跟踪项目",
  cardUpdateTitle: "修改跟踪项目",
  cardDeleteTitle: "删除跟踪项目",
  confirmCreate: "确认创建",
  confirmUpdate: "确认修改",
  confirmDelete: "确认删除",
  revise: "再改改",
  cancel: "取消",
  closedApplied: "已生效",
  closedCancelled: "已取消",
  closedExpired: "已过期，请重新说一次。",
  closedOther: "已关闭",
  deleteWarningDefault: "这个项目的设置、信源和记录会一起删掉，无法恢复。",
  sourcesNone: "还没有信源",
  sourcesText: (total: number, names: string, more: boolean) =>
    `${total} 个信源${names ? `：${names}${more ? " 等" : ""}` : ""}`,
};

export type Strings = typeof zh;

export const en: Strings = {
  navToday: "Today",
  navChat: "Chat",
  disclaimer: "AI-generated summaries — the originals prevail",
  unknownSource: "Unknown source",
  projectsCount: (n: number) => (n === 1 ? "1 project" : `${n} projects`),
  loadingToday: "Loading today's issue…",
  loadingIssue: "Loading this issue…",
  loadingArchive: "Loading the archive…",
  failedTitle: "This issue won't open right now. Try again shortly.",
  retry: "Try again",
  firstTitle: "What do you want to follow?",
  firstSub: "Name a direction, and every morning at 08:00 your time you get the 3 things most worth knowing.",
  goChat: "Say it in Chat",
  preparingTitle: "Your first issue is being prepared",
  preparingText: (label: string) =>
    label
      ? `New progress for "${label}" will appear here, updating every morning at 08:00 your time.`
      : "New progress will appear here, updating every morning at 08:00 your time.",
  zeroTitle: "Nothing worth interrupting you today",
  zeroSub: "Nothing new in the sources you follow met the important-update bar. Updates tomorrow morning at 08:00.",
  updateEveryMorning: "Updates tomorrow morning at 08:00",
  remindMe: "Remind me",
  reminderSet: "Reminder set",
  remindOk: "Tomorrow's reminder is set",
  remindDeclined: "Couldn't subscribe; you can try again next time",
  remindH5: "Reminders work in the WeChat mini program",
  archive: "Archive",
  archiveCount: (n: number) => (n === 1 ? "1 issue" : `${n} issues`),
  archiveEmpty: "No archive yet",
  archiveEmptyCta: "See today's",
  issueFooter: (monthDay: string) => `This is the ${monthDay} issue`,
  backToday: "Back to today",
  issueMissingTitle: "This issue is gone",
  issueZeroTitle: "Nothing worth interrupting you that day",
  summaryLabel: "What it says · AI summary",
  summaryPending: "The summary is on its way; check the original source.",
  copyLink: "Copy original link",
  copied: "Copied ✓",
  copiedToast: "Original link copied",
  muteTopic: (tag: string) => `Stop seeing "${tag}"`,
  mutePrefill: (tag: string) => `I don't want to see more "${tag}" content`,
  collapse: "Collapse",
  signedOutLead: "Every day at 08:00 your time, the 3 things most worth knowing from what you follow.",
  wechatDisabled: "WeChat mini-program sign-in is not enabled on this site. Please sign in on the web.",
  wechatLogin: "Sign in with WeChat",
  bindHint: "This WeChat account is not bound yet. Bind it to an existing account with a web-generated code, or create a new one.",
  bindCodePlaceholder: "Bind code, e.g. ABCD-EFGH",
  bindSubmit: "Bind existing account",
  createAccount: "Create new account",
  tokenHint: "Paste your web sign-in token here. On the same domain, your web sign-in cookie works too.",
  tokenPlaceholder: "Sign-in token",
  tokenSubmit: "Sign in with token",
  tokenBadToast: "That token doesn't work",
  bindPageTitle: "Bind your Topka account",
  bindPageSub: "Enter a one-time bind code. Your WeChat can then see your Today and your chat projects.",
  bindCodeShortPlaceholder: "8-character bind code",
  bindButton: "Bind",
  bindingBusy: "Binding…",
  signedOutToast: "Signed out",
  chatPlaceholder: "What do you want to track…",
  send: "Send",
  thinking: "Thinking…",
  chatHint: "Say what you want to track or understand, e.g. “Help me track humanoid robots.” I'll ask a few questions to get it right, and nothing is created until you confirm.",
  chatFailed: "That didn't get an answer; please try again later.",
  cardFailed: "That card didn't go through; try again.",
  chatLoadFailed: "Chat won't open right now; please try again later.",
  projectsLoadFailed: "Projects won't open right now; please try again later.",
  projectsButton: (n: number) => `My projects (${n})`,
  projectsTitle: "My projects",
  projectsCountSheet: (n: number) => (n === 1 ? "1 project" : `${n} projects`),
  noProjects: "No projects yet. Just say what you want to track.",
  focusLabel: "Focus",
  exclusionsLabel: "Excluded",
  focusDefault: "Not specified",
  none: "None",
  sourcesCount: (n: number) => (n === 1 ? "1 source" : `${n} sources`),
  createdOn: (monthDay: string) => `Created ${monthDay}`,
  deleteProject: "Delete",
  sheetTip: "Tap a project to fill the input with “Edit…: ”, then say how you want to change it.",
  signOut: "Sign out",
  editPrefill: (target: string) => `Edit ${target}: `,
  listJoin: "; ",
  other: "Other",
  intakeHow: "How I organized this",
  kAsk: "What you first said",
  kProblem: "The real problem",
  kFacts: "Confirmed",
  kAssumptions: "To verify",
  kVariables: "Key variables",
  kObject: "Object",
  kTarget: "Target",
  kFocus: "Focus",
  kExclude: "Excluded",
  kSources: "Sources",
  kTrack: "What to track",
  kJudgement: "Judgement",
  kReasons: "Why",
  kNext: "Next",
  kCreated: "Created",
  expandAll: "Show all",
  cardCreateTitle: "New tracking project",
  cardUpdateTitle: "Edit tracking project",
  cardDeleteTitle: "Delete tracking project",
  confirmCreate: "Confirm create",
  confirmUpdate: "Confirm changes",
  confirmDelete: "Confirm delete",
  revise: "Revise",
  cancel: "Cancel",
  closedApplied: "Applied",
  closedCancelled: "Cancelled",
  closedExpired: "Expired — say it again to get a new card.",
  closedOther: "Closed",
  deleteWarningDefault: "This project's settings, sources and history will be deleted for good.",
  sourcesNone: "No sources yet",
  sourcesText: (total: number, names: string, more: boolean) =>
    `${total === 1 ? "1 source" : `${total} sources`}${names ? `: ${names}${more ? ", …" : ""}` : ""}`,
};

const STRINGS: Record<UiLocale, Strings> = { "zh-CN": zh, en };

export function getStrings(locale: UiLocale): Strings {
  return STRINGS[locale];
}

export function localeFromTag(tag: string | null | undefined): UiLocale {
  return String(tag ?? "").toLowerCase().startsWith("en") ? "en" : "zh-CN";
}

function detectInitialLocale(): UiLocale {
  try {
    return localeFromTag(globalThis.navigator?.language);
  } catch {
    return "zh-CN";
  }
}

let currentLocale: UiLocale = detectInitialLocale();
const listeners = new Set<() => void>();

export function localeNow(): UiLocale {
  return currentLocale;
}

export function setLocale(next: UiLocale | string | null | undefined): void {
  const loc = localeFromTag(next ?? currentLocale);
  if (loc === currentLocale) return;
  currentLocale = loc;
  for (const fn of listeners) fn();
}

/** The reader's account locale (GET /api/auth/me), when a session answers it. */
export async function loadLocaleFromMe(): Promise<void> {
  try {
    const { user } = await api.me();
    if (user?.locale) setLocale(user.locale);
  } catch {
    // Signed out, or the account endpoint is cookie-only on this host: keep the detected locale.
  }
}

export function useLocale(): UiLocale {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return currentLocale;
}

export function useStrings(): Strings {
  return getStrings(useLocale());
}

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-28" (or an ISO instant) as `12月28日` / `Dec 28`; "" when unparseable. */
export function monthDayLabel(iso: string | null | undefined, locale: UiLocale): string {
  const raw = String(iso ?? "").trim();
  if (!raw) return "";
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00Z` : raw);
  if (Number.isNaN(d.getTime())) return "";
  if (locale === "en") return `${MONTHS_EN[d.getUTCMonth()]} ${d.getUTCDate()}`;
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

/** Today's calendar day as YYYY-MM-DD in the device's local time. */
export function todayLocalISODate(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
