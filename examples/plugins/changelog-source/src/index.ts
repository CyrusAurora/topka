// Minimal source plugin package example: reads a JSON changelog endpoint using the SDK's
// SSRF-guarded ctx.fetch(). Load it with:
//   TOPKA_PLUGINS=examples/plugins/changelog-source
// See docs/plugins.md for creating, previewing, and collecting a source of kind "changelog".
import { definePlugin } from "@topka/plugin-sdk";

interface ChangelogEntry {
  link: string;
  title: string;
  date?: string;
  summary?: string;
}

export default definePlugin({
  name: "topka-plugin-changelog-example",
  inject: ["sources"],
  apply(ctx) {
    ctx.sources.register({
      kind: "changelog",
      configKeys: ["url"],
      async read(source) {
        const url = String(source.config.url ?? "").trim();
        if (!url) throw new Error("source config.url is required");
        const res = await ctx.fetch(url, { timeoutMs: 30_000 });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const entries = res.json<ChangelogEntry[]>();
        if (!Array.isArray(entries)) throw new Error("changelog response must be a JSON array");
        return {
          candidates: entries.map((e) => ({
            url: e.link,
            title: e.title,
            publishedAt: e.date ? new Date(e.date) : null,
            excerpt: e.summary ?? null,
          })),
          cursor: { lastSeen: entries[0]?.link },
        };
      },
    });
  },
});
