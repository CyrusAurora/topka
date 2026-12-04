// The online demo's issues: a fixed sample shipped in the repository (apps/web/demo/sample/<lang>/),
// one set per page language, read relative to the visitor's day. The newest sample issue is always
// "today" (the day turns at 08:00, when a real Topka fixes its issue) and every other date moves by
// the same number of days, so the gaps between issues and the times on the cards stay as they were.
// Pure: the caller fetches the files.

export type SampleLang = "zh-CN" | "en";
export const SAMPLE_LANGS: readonly SampleLang[] = ["zh-CN", "en"];
/** The hour a new issue appears, in the visitor's zone. */
export const ISSUE_HOUR = 8;

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const ITEM_ID = /^(\d{4}-\d{2}-\d{2})-(\d+)$/;
const ISSUE_FILE = /^issues\/(\d{4}-\d{2}-\d{2})\.json$/;

/** The visitor's issue day: the calendar date ISSUE_HOUR hours ago in `timeZone`. */
export function issueDay(now: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(now - ISSUE_HOUR * 3_600_000));
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function shiftDay(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** Every date, timestamp and item id in `value`, moved by `days`. */
export function shiftDates<T>(value: T, days: number): T {
  if (days === 0) return value;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      if (DATE.test(v)) return shiftDay(v, days);
      if (STAMP.test(v)) return new Date(Date.parse(v) + days * DAY_MS).toISOString();
      const id = ITEM_ID.exec(v);
      return id ? `${shiftDay(id[1]!, days)}-${id[2]}` : v;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

export interface SampleEnv {
  /** One shipped file, e.g. "en/meta.json"; null when missing. */
  read(path: string): Promise<unknown | null>;
  lang(): SampleLang;
  timeZone(): string;
  now?: () => number;
}

/** The demo's data reader: "meta.json", "today.json", "issues.json", "issues/<date>.json" in visitor days. */
export function sampleData(env: SampleEnv): (path: string) => Promise<unknown | null> {
  const now = env.now ?? (() => Date.now());
  return async (path) => {
    const lang = SAMPLE_LANGS.includes(env.lang()) ? env.lang() : "en";
    const meta = (await env.read(`${lang}/meta.json`)) as { latestIssueDate?: string | null } | null;
    if (!meta?.latestIssueDate) return path === "meta.json" ? meta : null;
    const days = daysBetween(meta.latestIssueDate, issueDay(now(), env.timeZone()));
    const file = ISSUE_FILE.exec(path);
    const raw = await env.read(`${lang}/${file ? `issues/${shiftDay(file[1]!, -days)}.json` : path}`);
    return raw === null ? null : shiftDates(raw, days);
  };
}
