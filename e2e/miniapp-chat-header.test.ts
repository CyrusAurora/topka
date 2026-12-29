// Render the mini-program chat header styles without requiring the separate mini-program build.
// Scrolled messages must stay hidden from the top of the page through a clear gap below 我的项目.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright-core";

const source = readFileSync(new URL("../apps/miniapp/src/app.scss", import.meta.url), "utf8");
function rule(selector: string): string {
  const start = source.indexOf("\n" + selector + " {");
  assert.ok(start >= 0, "missing style " + selector);
  const end = source.indexOf("}", start);
  return source.slice(start + 1, end + 1);
}

test("miniapp chat: scrolled messages stay clear of the sticky project button", async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 420 } });
    const styles = [".m-page", ".navbar", ".navbar-row", ".nav-spacer", ".chat-page", ".projbar", ".projbar::before", ".projbtn", ".msg"]
      .filter((s) => s !== ".projbar::before" || source.includes("\n" + s + " {"))
      .map(rule).join("\n")
      .replace(/(\d+(?:\.\d+)?)px/g, (_, n: string) => String(Number(n) * 390 / 750) + "px");
    await page.setContent(
      "<style>html,body{margin:0;--paper:#f4f2ec;--ink:#2b2826;background:#f4f2ec}" + styles + "</style>" +
      '<div class="m-page chat-page"><div class="navbar" style="height:48px">Chat</div>' +
      '<div class="nav-spacer" style="height:48px"></div>' +
      '<div class="projbar" style="top:48px"><span class="projbtn">Projects</span></div>' +
      '<div id="messages" style="height:1200px;background:#fff"></div></div>'
    );
    // The spacer and navbar heights above are device pixels, as in the app.
    const pixels = async (points: [number, number][]) => {
      const png = (await page.screenshot()).toString("base64");
      return page.evaluate(async ({ png, points }) => {
        const img = new Image();
        img.src = "data:image/png;base64," + png;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        return points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3)).join(","));
      }, { png, points });
    };

    const initial = await page.locator("#messages").evaluate((el) => el.getBoundingClientRect().top);
    assert.deepEqual(await pixels([[200, Math.ceil(initial) + 1]]), ["255,255,255"], "first message is fully visible before scrolling");

    for (const y of [40, 120, 300]) {
      await page.evaluate((top) => window.scrollTo(0, top), y);
      const bounds = await page.evaluate(() => {
        const bar = document.querySelector(".projbar")!.getBoundingClientRect();
        const button = document.querySelector(".projbtn")!.getBoundingClientRect();
        return { top: bar.top, left: bar.left, right: bar.right, buttonBottom: button.bottom };
      });
      assert.equal(bounds.top, 48);
      assert.equal(bounds.left, 0);
      assert.equal(bounds.right, 390);
      const points: [number, number][] = [];
      for (let yy = 46; yy <= Math.floor(bounds.buttonBottom + 10); yy++) {
        for (const x of [2, 140, 250, 387]) points.push([x, yy]);
      }
      const got = await pixels(points);
      const bad = got.findIndex((c) => c !== "244,242,236");
      assert.equal(bad, -1, "message visible at " + JSON.stringify(points[bad]) + " after scrolling to " + y);
    }
  } finally {
    await browser.close();
  }
});
