// The one door external HTML enters through. cheerio 1.2.0 still bundles parse5 7 and
// domutils 3, whose advisories (GHSA-wp8c-jm64-5g84; the domutils deep/wide-document set)
// are only fixed in majors cheerio cannot take yet: domutils 4 removed isTag, which
// cheerio-select calls for every selector. parse5 is overridden to 8.1.1 in the root
// package.json; the rest is bounded here so a hostile page fails its own item, not the
// worker: unpaired surrogates are replaced before parsing, and input that is oversized
// or nested past any real page is refused before the parser recurses on it.
import * as cheerio from "cheerio";

/** Fetches already cap bodies at 8 MB; this bounds bodies arriving by other routes (feed JSON). */
export const MAX_HTML_CHARS = 8 * 1024 * 1024;
/** Real pages nest tens of levels; domutils recurses per level and overflows near 5,000. */
export const MAX_HTML_DEPTH = 512;

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
]);

/** Unpaired surrogates (two low ones crash parse5 < 8.1.1) become U+FFFD, as browsers show them. */
export function stripLoneSurrogates(s: string): string {
  return s
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, "�")
    .replace(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "�");
}

/**
 * Approximate nesting depth from tag scanning alone: comments, declarations and the raw-text
 * elements' contents are skipped, void and self-closing tags do not open a level, and a close
 * tag never takes the depth below zero. Approximation is fine — the bound only has to refuse
 * documents far past anything a browser renders, before the recursive parser sees them.
 */
export function htmlDepth(html: string): number {
  let depth = 0;
  let max = 0;
  const tag = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = tag.exec(html)) !== null) {
    const name = m[2]?.toLowerCase();
    if (!name) continue;
    if (m[1] === "/") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (VOID_TAGS.has(name) || m[4] === "/") continue;
    depth++;
    if (depth > max) max = depth;
    if (name === "script" || name === "style" || name === "textarea" || name === "title") {
      const close = html.toLowerCase().indexOf(`</${name}`, tag.lastIndex);
      if (close >= 0) tag.lastIndex = close;
    }
  }
  return max;
}

export class HtmlTooLargeError extends Error {}

/** cheerio.load for untrusted HTML: bounded size and depth, surrogates made safe first. */
export function loadHtml(html: string, fragment = false): cheerio.CheerioAPI {
  if (html.length > MAX_HTML_CHARS) throw new HtmlTooLargeError(`html over ${MAX_HTML_CHARS} chars`);
  const clean = stripLoneSurrogates(html);
  if (htmlDepth(clean) > MAX_HTML_DEPTH) throw new HtmlTooLargeError(`html nested over ${MAX_HTML_DEPTH} levels`);
  return fragment ? cheerio.load(clean, null, false) : cheerio.load(clean);
}
