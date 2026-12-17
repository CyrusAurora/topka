// The built-in source kinds, one plugin each. They register with the kernel like any other plugin;
// the readers themselves stay in ../sources/.
import { definePlugin } from "@topka/plugin-sdk";
import { fetchJsonList } from "../sources/json-list.ts";
import { fetchRss } from "../sources/rss.ts";
import type { Candidate, SourceRow } from "../sources/types.ts";
import { fetchWebList } from "../sources/web-list.ts";
import { fetchXSearch } from "../sources/x.ts";

export const sourceRss = definePlugin({
  name: "topka-source-rss",
  inject: ["sources"],
  apply(ctx) {
    ctx.sources.register<SourceRow, Candidate>({
      kind: "rss",
      // ETag / Last-Modified of the last stored run; dropped when items were held back, so they come again.
      validatorKeys: ["rss"],
      async read(source, { force, firstImport }) {
        const rss = await fetchRss(source, { force });
        return {
          candidates: rss.candidates,
          // The first import has a smaller backfill cap than later runs: the next run reads the ordinary
          // window before accepting 304s.
          cursor: { rss: firstImport ? undefined : rss.validator },
          detail: rss.notModified ? { notModified: true, httpStatus: 304 } : null,
        };
      },
    });
  },
});

export const sourceWebList = definePlugin({
  name: "topka-source-web-list",
  inject: ["sources"],
  apply(ctx) {
    ctx.sources.register<SourceRow, Candidate>({ kind: "web_list", read: async (source) => ({ candidates: await fetchWebList(source) }) });
  },
});

export const sourceJsonList = definePlugin({
  name: "topka-source-json-list",
  inject: ["sources"],
  apply(ctx) {
    ctx.sources.register<SourceRow, Candidate>({ kind: "json_list", read: async (source) => ({ candidates: await fetchJsonList(source) }) });
  },
});

export const sourceX = definePlugin({
  name: "topka-source-x",
  inject: ["sources"],
  apply(ctx) {
    ctx.sources.register<SourceRow, Candidate>({
      kind: "x_search",
      // X keeps every post it read: its watermark already covers them, so a cut would lose them.
      keepsAllItems: true,
      async read(source) {
        const x = await fetchXSearch(source);
        return {
          candidates: x.candidates,
          cursor: {
            ...(x.lastId ? { lastTweetId: x.lastId } : {}),
            // A search longer than one run keeps its position for the next runs (shown in the admin).
            xBacklog: x.backlog.length ? x.backlog : undefined,
          },
          detail: { pages: x.pages, truncated: x.truncated, backlog: x.backlog.length, backlogPages: x.backlogPages, dropped: x.dropped },
        };
      },
    });
  },
});

// WeChat official accounts are reconciled by the mp job and external sources only receive reports:
// both are kinds without a reader, so a scheduled collection skips them.
export const sourceMpAccount = definePlugin({
  name: "topka-source-mp-account",
  inject: ["sources"],
  apply(ctx) {
    ctx.sources.register({ kind: "mp_account" });
  },
});

export const sourceExternal = definePlugin({
  name: "topka-source-external",
  inject: ["sources"],
  apply(ctx) {
    ctx.sources.register({ kind: "external" });
  },
});
