// /api/admin/*: queries are GET, creation POST, edits PATCH, business commands POST.
// Every route goes through adminHandler (session + CSRF); manual changes are audited in the modules.
import { readFile } from "node:fs/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { actorOf } from "@topka/backend/admin/auth";

import { importSelectBenchRun, listSelectBenchRuns, selectBenchRun } from "@topka/backend/admin/selectbench";
import { modelsOverview, switchModel } from "@topka/backend/admin/models";

import { contentChain, detachFromFact, mergeStories, overrideFields, recordContentWithdrawal, rerun, searchContent, setVisibility } from "@topka/backend/admin/content";
import { banSource, eraseFeedback, feedbackScreenshot, listFeedback, unbanSource, updateFeedback } from "@topka/backend/admin/feedback";
import { releaseReceipt, requeueFailedArticles, runsOverview } from "@topka/backend/admin/runs";
import { listBudgets, replaceContactQr, updateBudget } from "@topka/backend/admin/settings";
import { createSource, fetchNow, listSources, previewSource, sourceDetail, updateSource } from "@topka/backend/admin/sources";
import { sql } from "@topka/backend/db";
import { audit } from "@topka/backend/admin/auth";
import { confirmInstall, listInstalledPlugins, planInstall, pluginIndex, PluginInstallError, removeInstalledPlugin, setInstalledPluginEnabled } from "@topka/backend/plugin-install/index";
import { loadContact } from "@topka/backend/site/contact";
import { sendProblem } from "../http/respond.ts";
import { LIMITS } from "../http/rate-limit.ts";
import { adminHandler } from "./admin-auth.ts";

type Q = Record<string, string | undefined>;
const q = (req: FastifyRequest) => req.query as Q;
const body = <T = Record<string, unknown>>(req: FastifyRequest) => (req.body ?? {}) as T;
const param = (req: FastifyRequest, name: string) => (req.params as Record<string, string>)[name]!;
const notFound = (req: FastifyRequest, reply: FastifyReply) => sendProblem(req, reply, { status: 404, code: "not_found", detail: "Not found." });
const orNotFound = <T>(req: FastifyRequest, reply: FastifyReply, value: T | null) => (value === null || value === undefined ? notFound(req, reply) : value);
const page = (req: FastifyRequest) => Math.max(1, Number(q(req).page) || 1);

function decodeImage(dataUrl: unknown): Buffer {
  const m = /^data:image\/(png|jpeg|webp);base64,(.+)$/s.exec(String(dataUrl ?? ""));
  if (!m) throw Object.assign(new Error("image must be a PNG, JPEG or WebP data URL"), { statusCode: 400 });
  return Buffer.from(m[2]!, "base64");
}

export function registerAdmin(app: FastifyInstance) {
  // Third-party plugins: inspect (manifest + engines check, nothing installed), then confirm that plan.
  const installCall = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e: unknown) {
      if (e instanceof PluginInstallError) throw e;
      throw e;
    }
  };
  app.get("/api/admin/plugins", adminHandler(async () => ({ installed: await listInstalledPlugins(), index: await pluginIndex() })));
  app.post("/api/admin/plugins/inspect", adminHandler(async (req) => installCall(() => planInstall(body<{ spec?: unknown }>(req).spec))));
  app.post("/api/admin/plugins/install", adminHandler(async (req, _reply, admin) => installCall(async () => {
    const installed = await confirmInstall(body<{ planId?: unknown }>(req).planId);
    await audit(actorOf(admin), "plugin.install", "plugin:" + installed.name, null, null, { version: installed.version, source: installed.source });
    return { installed, restartRequired: true };
  })));
  app.post("/api/admin/plugins/enabled", adminHandler(async (req, _reply, admin) => installCall(async () => {
    const name = String(body<{ name?: unknown }>(req).name ?? "");
    const enabled = body<{ enabled?: unknown }>(req).enabled === true;
    const p = await setInstalledPluginEnabled(name, enabled);
    await audit(actorOf(admin), enabled ? "plugin.enable" : "plugin.disable", "plugin:" + name, null, null, { enabled });
    return { plugin: p, restartRequired: true };
  })));
  app.post("/api/admin/plugins/remove", adminHandler(async (req, _reply, admin) => installCall(async () => {
    const name = String(body<{ name?: unknown }>(req).name ?? "");
    const p = await removeInstalledPlugin(name);
    await audit(actorOf(admin), "plugin.remove", "plugin:" + name, null, { version: p.version }, null);
    return { removed: p.name, restartRequired: true };
  })));

  // Sources (F18)
  app.get("/api/admin/sources", adminHandler(async (req) => {
    const f = q(req);
    return listSources({ q: f.q, kind: f.kind, health: f.health, mode: f.mode, enabled: f.enabled as "true" | "false" | undefined, page: page(req) });
  }));
  app.post("/api/admin/sources", adminHandler(async (req, _reply, admin) => createSource(body(req), actorOf(admin))));
  app.post("/api/admin/sources/preview", adminHandler(async (req) => previewSource(body(req) as never)));
  app.get("/api/admin/sources/:id", adminHandler(async (req, reply) => orNotFound(req, reply, await sourceDetail(param(req, "id")))));
  app.patch("/api/admin/sources/:id", adminHandler(async (req, reply, admin) => {
    const b = body<{ patch: unknown; version: string; reason?: string }>(req);
    return orNotFound(req, reply, await updateSource(param(req, "id"), b, actorOf(admin)));
  }));
  app.post("/api/admin/sources/:id/preview", adminHandler(async (req, reply) => {
    const [s] = await sql`SELECT * FROM sources WHERE id = ${param(req, "id")}`;
    return s ? previewSource(s as never) : notFound(req, reply);
  }));
  app.post("/api/admin/sources/:id/fetch", adminHandler(async (req, reply, admin) => orNotFound(req, reply, await fetchNow(param(req, "id"), actorOf(admin)))));

  // Content and events (F19)
  app.get("/api/admin/content", adminHandler(async (req) => ({ rows: await searchContent(q(req).q ?? "") })));
  app.get("/api/admin/content/:id", adminHandler(async (req, reply) => orNotFound(req, reply, await contentChain(param(req, "id")))));
  app.post("/api/admin/content/:id/visibility", adminHandler(async (req, _reply, admin) => setVisibility(param(req, "id"), body(req) as never, actorOf(admin))));
  // The source withdrew it (or it is current again): an appended ledger record (article_withdrawals).
  app.post("/api/admin/content/:id/withdrawal", adminHandler(async (req, reply, admin) => orNotFound(req, reply, await recordContentWithdrawal(param(req, "id"), body(req), actorOf(admin)))));
  app.post("/api/admin/content/:id/override", adminHandler(async (req, _reply, admin) => overrideFields(param(req, "id"), body(req) as never, actorOf(admin))));
  app.post("/api/admin/content/:id/rerun", adminHandler(async (req, reply, admin) => {
    const b = body<{ step: "extract" | "analyze" | "group" }>(req);
    const requestId = String(req.headers["idempotency-key"] ?? "");
    return orNotFound(req, reply, await rerun(param(req, "id"), b.step, requestId, actorOf(admin)));
  }));
  app.post("/api/admin/content/:id/detach", adminHandler(async (req, _reply, admin) => detachFromFact(param(req, "id"), String(body(req).reason ?? ""), actorOf(admin))));
  app.post("/api/admin/stories/merge", adminHandler(async (req, _reply, admin) => {
    const b = body<{ from: number; into: number; reason: string }>(req);
    return mergeStories(Number(b.from), Number(b.into), b.reason, actorOf(admin));
  }));

  // Feedback
  app.get("/api/admin/feedback", adminHandler(async (req) => listFeedback({ status: q(req).status, q: q(req).q, page: page(req) })));
  app.patch("/api/admin/feedback/:id", adminHandler(async (req, reply, admin) => orNotFound(req, reply, await updateFeedback(Number(param(req, "id")), body(req) as never, actorOf(admin)))));
  app.post("/api/admin/feedback/:id/erase", adminHandler(async (req, reply, admin) => orNotFound(req, reply, await eraseFeedback(Number(param(req, "id")), String(body(req).reason ?? ""), actorOf(admin)))));
  app.get("/api/admin/feedback/:id/screenshot", { config: { rateLimit: LIMITS.file } }, adminHandler(async (req, reply) => {
    const file = await feedbackScreenshot(Number(param(req, "id")));
    const data = file ? await readFile(file).catch(() => null) : null;
    if (!data) return notFound(req, reply);
    const ext = file!.split(".").pop();
    return reply.type(ext === "jpeg" || ext === "jpg" ? "image/jpeg" : `image/${ext}`).send(data);
  }));
  app.post("/api/admin/feedback-bans", adminHandler(async (req, reply, admin) => {
    const b = body<{ sourceHash: string; reason: string }>(req);
    await banSource(b.sourceHash, b.reason, actorOf(admin));
    return reply.code(204).send();
  }));
  app.delete("/api/admin/feedback-bans/:hash", adminHandler(async (req, reply, admin) => {
    await unbanSource(param(req, "hash"), actorOf(admin));
    return reply.code(204).send();
  }));

  // Runs (F20)
  app.get("/api/admin/runs", adminHandler(async () => runsOverview()));
  app.post("/api/admin/receipts/:id/release", adminHandler(async (req, reply, admin) => orNotFound(req, reply, await releaseReceipt(Number(param(req, "id")), body(req) as never, actorOf(admin)))));
  app.post("/api/admin/processing/requeue", adminHandler(async (req, _reply, admin) => requeueFailedArticles(body(req) as never, actorOf(admin))));

  // Settings
  app.get("/api/admin/settings", adminHandler(async () => ({ contact: await loadContact(), budgets: await listBudgets() })));
  app.post("/api/admin/settings/contact-qr", adminHandler(async (req, _reply, admin) => {
    const b = body<{ slot: "wechatQr" | "feishuQr"; image: string }>(req);
    return replaceContactQr({ slot: b.slot, data: decodeImage(b.image) }, actorOf(admin));
  }));
  app.put("/api/admin/budgets/:service", adminHandler(async (req, _reply, admin) => updateBudget(param(req, "service"), body(req) as never, actorOf(admin))));


  // Models and evaluation (F20)
  app.get("/api/admin/models", adminHandler(async (req) => modelsOverview(Math.min(90, Number(q(req).days) || 7))));
  app.post("/api/admin/models/:capability", adminHandler(async (req, _reply, admin) => {
    const b = body<{ model: string | null; reason: string }>(req);
    return switchModel(param(req, "capability"), b.model ?? null, String(b.reason ?? ""), actorOf(admin));
  }));

  // SelectBench
  app.get("/api/admin/selectbench", adminHandler(async () => ({ runs: await listSelectBenchRuns() })));
  app.get("/api/admin/selectbench/:id", adminHandler(async (req, reply) => {
    const f = q(req);
    return orNotFound(req, reply, await selectBenchRun(param(req, "id"), { model: f.model, outcome: f.outcome, stratum: f.stratum, disagree: f.disagree === "1" }));
  }));
  app.post("/api/admin/selectbench/import", adminHandler(async (req, _reply, admin) => {
    const b = body<{ label: string; report: unknown }>(req);
    return importSelectBenchRun(b.report, String(b.label || "导入的对比运行"), actorOf(admin));
  }));

  // Attention counts for the navigation.
  app.get("/api/admin/nav-counts", adminHandler(async () => {
    const [c] = await sql<Record<string, number>[]>`
      SELECT (SELECT count(*)::int FROM feedback WHERE status = 'new') AS feedback,
             (SELECT count(*)::int FROM sources WHERE enabled AND health = 'failing') AS sources,
             (SELECT count(*)::int FROM receipts WHERE status = 'unknown') AS runs`;
    return c;
  }));

  // Audit trail
  app.get("/api/admin/audit", adminHandler(async (req) => {
    const f = q(req);
    const rows = await sql`
      SELECT id, created_at, actor, action, subject, reason, before, after FROM audit_log
      WHERE (${f.subject ?? null}::text IS NULL OR subject = ${f.subject ?? null}) AND (${f.action ?? null}::text IS NULL OR action LIKE ${`${f.action ?? ""}%`})
      ORDER BY created_at DESC LIMIT 100 OFFSET ${(page(req) - 1) * 100}`;
    return { page: page(req), rows };
  }));
}
