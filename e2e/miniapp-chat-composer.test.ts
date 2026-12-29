// The mini-program composer sits on an opaque bar reaching the bottom of the viewport,
// and the last message remains fully visible above it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright-core";

const source = readFileSync(new URL("../apps/miniapp/src/app.scss", import.meta.url), "utf8");
const chat = readFileSync(new URL("../apps/miniapp/src/pages/chat/index.tsx", import.meta.url), "utf8");

function rule(selector: string): string {
  const start = source.indexOf("\n" + selector + " {");
  assert.ok(start >= 0, "missing style " + selector);
  return source.slice(start + 1, source.indexOf("}", start) + 1);
}

test("miniapp chat: composer covers the bottom safe area and leaves the last message visible", async () => {
  assert.match(chat, /<View className="input-dock">\s*<View className="inputbar">/);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 420 } });
    const cdp = await page.context().newCDPSession(page);
    const styles = [".m-page", ".chat-page", ".thread-spacer", ".input-dock", ".inputbar", ".mask"]
      .map(rule).join("\n")
      .replace(/(\d+(?:\.\d+)?)px/g, (_, n: string) => String(Number(n) * 390 / 750) + "px");

    for (const safe of [0, 34]) {
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: safe } });
      await page.setContent(
        "<style>html,body{margin:0;--paper:#f4f2ec;--hair:#d9d3c9;background:#f4f2ec}" + styles + "</style>" +
        '<div class="m-page chat-page"><div style="height:1000px;background:#fff"></div>' +
        '<div id="last" style="height:40px;background:#fff">Last message</div>' +
        '<div class="thread-spacer"></div>' +
        '<div class="input-dock"><div class="inputbar">Composer</div></div></div>'
      );
      for (const bottom of [false, true]) {
        await page.evaluate((end) => window.scrollTo(0, end ? document.documentElement.scrollHeight : 100), bottom);
        const m = await page.evaluate(() => {
          const rect = (s: string) => {
            const r = document.querySelector(s)!.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
          };
          return {
            dock: rect(".input-dock"), input: rect(".inputbar"), last: rect("#last"),
            z: Number(getComputedStyle(document.querySelector(".input-dock")!).zIndex),
          };
        });
        assert.equal(m.dock.left, 0);
        assert.equal(m.dock.right, 390);
        assert.equal(m.dock.bottom, 420);
        assert.ok(420 - m.input.bottom >= 16 + safe, "composer respects bottom padding and safe area");
        assert.ok(m.z < Number(/z-index:\s*(\d+)/.exec(rule(".mask"))![1]), "project sheet remains above the composer");
        if (bottom) assert.ok(m.last.bottom <= m.dock.top, "last message scrolls fully above the composer");

        const png = (await page.screenshot()).toString("base64");
        const colors = await page.evaluate(async ({ png, m }) => {
          const img = new Image();
          img.src = "data:image/png;base64," + png;
          await img.decode();
          const canvas = document.createElement("canvas");
          canvas.width = img.width; canvas.height = img.height;
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(img, 0, 0);
          const points = [[2, 400], [387, 400], [195, 419], [195, Math.floor(m.input.bottom) + 2], [195, Math.ceil(m.dock.top) + 2]];
          return points.map(([x, y]) => Array.from(ctx.getImageData(x!, y!, 1, 1).data.slice(0, 3)).join(","));
        }, { png, m });
        assert.deepEqual(colors, colors.map(() => "244,242,236"), "no content shows around or below the composer");
      }
    }
  } finally {
    await browser.close();
  }
});
