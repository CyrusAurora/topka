// Chat header regression: the sticky project bar is an opaque full-width strip, and leaves enough space
// below the project button before scrolled messages appear.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../apps/miniapp/src/app.scss", import.meta.url), "utf8");
const chat = readFileSync(new URL("../apps/miniapp/src/pages/chat/index.tsx", import.meta.url), "utf8");
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^$\{}()|\]\\]/g, "\\$&");
  const m = new RegExp("(?:^|\\n)" + escaped + "\\s*\\{([^}]*)\\}").exec(css);
  assert.ok(m, "missing CSS rule " + selector);
  return m[1]!;
}

test("chat project bar covers the full width below the nav bar and keeps scrolled messages clear of the button", () => {
  const bar = rule(".projbar");
  assert.match(bar, /position:\s*sticky/);
  assert.match(bar, /background:\s*var\(--paper\)/);
  assert.match(bar, /align-self:\s*stretch/);
  assert.match(rule(".projbar::before"), /bottom:\s*100%/);
  assert.match(rule(".projbar::before"), /background:\s*var\(--paper\)/);
  const padding = /padding:\s*(\d+)px\s+(\d+)px\s+(\d+)px/.exec(bar);
  assert.ok(padding, "project bar defines its padding");
  assert.ok(Number(padding[3]) >= 24, "at least 24 design pixels separate the sticky button from scrolled messages");
  assert.doesNotMatch(css, /\.projbar::after/, "no overlay covers the first message before scrolling");
  const z = (text: string) => Number(/z-index:\s*(\d+)/.exec(text)?.[1]);
  assert.ok(z(bar) < z(rule(".navbar")), "the project bar stays below the nav bar");
  assert.match(chat, /className="projbar" style=\{\{\s*top:\s*navHeight\s*\}\}/);
});
