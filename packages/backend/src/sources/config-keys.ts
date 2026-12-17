// The config keys each kind of source implements. Anything else is refused: a key a collector does not
// know would otherwise fall back silently to the generic parse (menus and sentence fragments as
// articles, dates never found).
import { sourceKind } from "./kinds.ts";
import type { SourceRow } from "./types.ts";

// Rules applied in collect.ts to every kind read through collectSource.
// Editorial hints read after collection (analyze.ts): "mixed" = the source also carries off-industry news.
const EDITORIAL = ["scope"];

const COLLECTED = [...EDITORIAL, "_topka", "allowUrlPrefixes", "denyUrlPrefixes", "ingestNoiseFilter", "itemUrlPrefixRewrite", "sortByPublishedAt", "detail", "fetchPublicContent", "includeIfMatches", "dailyCap"];

const KEYS: Record<SourceRow["kind"], string[]> = {
  rss: [...COLLECTED, "feedUrl", "summaryIsBody", "preserveUrlFragment", "allowCategories", "denyCategories"],
  web_list: [
    ...COLLECTED, "url", "baseUrl", "parseMode", "adapter", "cacheToleranceSeconds", "linksStartLine", "preserveUrlFragment",
    "itemSelector", "linkSelector", "titleSelector", "publishedAtSelector", "publishedAtRegex", "publishedAtUtcOffset",
    "watchMaxLinks", "watchMaxNew",
  ],
  json_list: [
    ...COLLECTED, "url", "mode", "method", "headers", "bodyJson", "jsonKey", "windowVar", "itemsPath", "itemsObjectValues",
    "titlePaths", "summaryPaths", "summaryIsBody", "authorPaths", "publishedAtPath", "publishedAtUnit", "externalIdPath",
    "urlTemplate", "urlTemplateFallback", "rawDropKeys", "requireBoolean", "minNumeric",
  ],
  // X accounts are mostly read in shards, which apply only these.
  x_search: [...EDITORIAL, "_topka", "ingestNoiseFilter", "itemUrlPrefixRewrite", "query", "searchType"],
  mp_account: [...EDITORIAL, "wxid", "ghid", "nickname"],
  external: [],
};

// Objects with fixed keys (headers and bodyJson are request data, free-form).
const NESTED: Record<string, string[]> = {
  _topka: ["initialBackfillLimit", "initialBackfillMonths"],
  ingestNoiseFilter: ["dropMarkers", "dropMarkersTitleOnly", "keepIfMatches"],
  includeIfMatches: ["title", "text"],
  itemUrlPrefixRewrite: ["from", "to"],
  requireBoolean: ["path", "equals"],
  minNumeric: ["path", "min"],
  detail: [
    "maxFetches", "publishedAtSelector", "publishedAtRegex", "publishedAtUtcOffset", "publishedAtAuthoritative", "upgradeDatePrecision",
    "titleSelector", "titleRegex", "titleAuthoritative", "summarySelector",
  ],
};

const VALUES: Record<string, string[]> = {
  adapter: ["mimo_home"],
  scope: ["mixed"],
  parseMode: ["html", "markdown", "docusaurus_changelog", "page_watch"],
};

const validPattern = (pattern: unknown): boolean => {
  if (typeof pattern !== "string" || pattern === "") return false;
  try {
    new RegExp(pattern, "i");
    return true;
  } catch {
    return false;
  }
};

/** The config entries a source of this kind would ignore or cannot run, e.g. ["adapter=site_cards", "detail.titleFoo"]. */
export function unsupportedConfig(kind: SourceRow["kind"], config: Record<string, unknown>): string[] {
  // Built-in kinds keep their lists here; a kind from another plugin declares its own.
  const allowed = new Set(KEYS[kind] ?? sourceKind(kind)?.configKeys ?? []);
  const out: string[] = [];
  for (const [key, value] of Object.entries(config ?? {})) {
    if (!allowed.has(key)) out.push(key);
    else if ((key === "dailyCap" || key === "watchMaxLinks" || key === "watchMaxNew") && !(Number.isInteger(value) && (value as number) >= 1)) out.push(`${key}=${String(value)}`);
    else if (key === "includeIfMatches" && (!value || typeof value !== "object" || Array.isArray(value))) out.push("includeIfMatches");
    else if (VALUES[key] && !VALUES[key]!.includes(String(value))) out.push(`${key}=${String(value)}`);
    else if (NESTED[key] && value && typeof value === "object") {
      for (const sub of Object.keys(value)) if (!NESTED[key]!.includes(sub)) out.push(`${key}.${sub}`);
      if (key === "includeIfMatches") for (const [sub, pattern] of Object.entries(value)) if (!validPattern(pattern)) out.push(`${key}.${sub} (not a regular expression)`);
    }
  }
  return out;
}

export class UnsupportedConfig extends Error {
  readonly statusCode = 400;
}

/** Refuses a config with entries its kind does not implement (admin create, edit and preview). */
export function assertSupportedConfig(kind: SourceRow["kind"], config: Record<string, unknown>): void {
  const bad = unsupportedConfig(kind, config);
  if (bad.length) throw new UnsupportedConfig(`不支持的配置项：${bad.join("、")}`);
}
