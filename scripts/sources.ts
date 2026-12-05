// Lists sources and switches them on or off. Only switched-on sources are collected and processed
// by models; switched-off ones stay in the database untouched.
//   node --env-file=.env scripts/sources.ts list [--enabled | --disabled] [--q TEXT]
//     (last success in the instance's schedule time, UTC+8, with the offset written out)
//   node --env-file=.env scripts/sources.ts toggle --on|--off --id ID [--id ID ...] [--reason TEXT]
//   node --env-file=.env scripts/sources.ts only --id ID [--id ID ...] [--reason TEXT]   (these on, all others off)
// --id takes a source id or its exact name.
import { parseArgs } from "node:util";
import { config } from "@topka/backend/config";
import { closeDb } from "@topka/backend/db";
import { stopBoss } from "@topka/backend/jobs/queue";
import { listSourceLines, onlySources, switchSources } from "@topka/backend/admin/source-switch";
import { toBeijingIso } from "@topka/contracts/time";

const USAGE = `usage:
  sources.ts list [--enabled | --disabled] [--q TEXT]
  sources.ts toggle --on|--off --id ID [--id ID ...] [--reason TEXT]
  sources.ts only --id ID [--id ID ...] [--reason TEXT]`;
const ACTOR = "ops-script";

const M = config.siteLocale === "en" ? {
  chooseEnabled: "--enabled and --disabled are mutually exclusive",
  articles: (n: number) => `${n} articles`,
  total: (n: number, on: number) => `${n} sources (${on} on)`,
  needId: "Give at least one --id",
  chooseOnOff: "Choose either --on or --off",
  switched: (on: boolean, changed: number, unchanged: number) => `${on ? "Turned on" : "Turned off"} ${changed}, ${unchanged} already ${on ? "on" : "off"}`,
  kept: (kept: number, newly: number, off: number) => `Kept ${kept} on (${newly} newly on), turned off the other ${off}`,
  notFound: (ids: string) => `Not found: ${ids}`,
  unknown: (command: string) => `Unknown command ${command}`,
  missing: "Missing command",
} : {
  chooseEnabled: "--enabled 和 --disabled 只能选一个",
  articles: (n: number) => `${n} 篇`,
  total: (n: number, on: number) => `共 ${n} 个（开 ${on}）`,
  needId: "至少给一个 --id",
  chooseOnOff: "--on 和 --off 必须选一个",
  switched: (on: boolean, changed: number, unchanged: number) => `${on ? "已打开" : "已关闭"} ${changed} 个，原本就是该状态 ${unchanged} 个`,
  kept: (kept: number, newly: number, off: number) => `保持打开 ${kept} 个（新打开 ${newly}），关闭其余 ${off} 个`,
  notFound: (ids: string) => `找不到：${ids}`,
  unknown: (command: string) => `不认识的命令 ${command}`,
  missing: "缺少命令",
};

function fail(message: string): never {
  console.error(`${message}\n${USAGE}`);
  process.exit(2);
}

const [command, ...rest] = process.argv.slice(2);
let values: { enabled?: boolean; disabled?: boolean; q?: string; on?: boolean; off?: boolean; id?: string[]; reason?: string };
try {
  ({ values } = parseArgs({
    args: rest,
    options: {
      enabled: { type: "boolean" }, disabled: { type: "boolean" }, q: { type: "string" },
      on: { type: "boolean" }, off: { type: "boolean" }, id: { type: "string", multiple: true }, reason: { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  }));
} catch (error) {
  fail((error as Error).message);
}

try {
  if (command === "list") {
    if (values.enabled && values.disabled) fail(M.chooseEnabled);
    const lines = await listSourceLines({ enabled: values.enabled ? true : values.disabled ? false : undefined, q: values.q });
    for (const s of lines) {
      console.log([s.enabled ? "on " : "off", s.id, s.kind, s.health, M.articles(s.articles), s.last_ok_at ? toBeijingIso(s.last_ok_at) : "-", s.name].join("\t"));
    }
    console.log(M.total(lines.length, lines.filter((s) => s.enabled).length));
  } else if (command === "toggle" || command === "only") {
    const ids = values.id ?? [];
    if (ids.length === 0) fail(M.needId);
    let missing: string[];
    if (command === "toggle") {
      if (!!values.on === !!values.off) fail(M.chooseOnOff);
      const r = await switchSources(ids, !!values.on, ACTOR, values.reason ?? null);
      console.log(M.switched(!!values.on, r.changed.length, r.unchanged.length));
      missing = r.missing;
    } else {
      const r = await onlySources(ids, ACTOR, values.reason ?? null);
      console.log(M.kept(r.changed.length + r.unchanged.length, r.changed.length, r.offed.length));
      missing = r.missing;
    }
    if (missing.length) {
      console.error(M.notFound(missing.join(", ")));
      process.exitCode = 1;
    }
  } else {
    fail(command ? M.unknown(command) : M.missing);
  }
} finally {
  await stopBoss();
  await closeDb();
}
