// The built-in MCP tools and resources, loaded through the plugin kernel like any other plugin.
// Every read is strictly read-only (zero model calls, zero DB writes) and scoped to caller.userId.
// Every project change is two-step: propose_project_change only creates a pending proposal; nothing
// changes until the user explicitly confirms and confirm_project_change applies it.
import { definePlugin, z } from "@topka/plugin-sdk";
import { cancelProposal, cardOf, confirmProposal, newProposal, proposeDelete, type ProposalPayload } from "../assistant/project-assistant.ts";
import { sql } from "../db.ts";
import { formatIssue, formatPastIssues, formatProjects, formatProposal, type ProjectSummary } from "../mcp/format.ts";
import { isIssueDate, issueCount, listArchive, listPastIssues, readIssue, shownIssueDate, userTimezone } from "../projects/issues.ts";
import { nextIssueAtInTz } from "../projects/issue-rules.ts";
import { requireProjectOwner } from "../publication/project-owner.ts";

const MAX_SOURCES = 20;
const clean = (s: string | undefined, max: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

async function loadUserProjects(userId: string): Promise<ProjectSummary[]> {
  const projects = await sql<{ id: string; slug: string; target: string; purpose: string; focus: string; exclusions: string }[]>`
    SELECT id, slug, target, purpose, focus, exclusions
    FROM tracking_projects
    WHERE owner_id = ${userId} AND status = 'active'
    ORDER BY created_at DESC, id`;
  if (!projects.length) return [];
  const ids = projects.map((p) => p.id);
  const links = await sql<{ project_id: string; source_id: string; name: string }[]>`
    SELECT ps.project_id, ps.source_id, s.name
    FROM project_sources ps
    JOIN sources s ON s.id = ps.source_id
    WHERE ps.project_id IN ${sql(ids)} AND NOT ps.paused
    ORDER BY s.name, ps.source_id`;
  const byProject = new Map<string, Array<{ id: string; name: string }>>();
  for (const row of links) {
    const list = byProject.get(row.project_id) ?? [];
    list.push({ id: row.source_id, name: row.name });
    byProject.set(row.project_id, list);
  }
  return projects.map((p) => ({
    ...p,
    sources: byProject.get(p.id) ?? [],
  }));
}

async function readTodayText(userId: string): Promise<string> {
  const now = new Date();
  const tz = await userTimezone(userId);
  const shown = await shownIssueDate(userId, now);
  const issue = shown ? await readIssue(userId, shown) : null;
  return formatIssue(issue, {
    nextAt: nextIssueAtInTz(now, tz).toISOString(),
    issueCount: await issueCount(userId),
  });
}

export const mcpCore = definePlugin({
  name: "topka-mcp",
  inject: ["mcp"],
  apply(ctx) {
    ctx.mcp.registerTool({
      name: "get_today_issue",
      title: "Get Today's Issue",
      description: "Read the authenticated user's current daily issue (at most 3 items, cut at 08:00 local time). Read-only; never calls any model or modifies state.",
      scope: "read",
      readOnly: true,
      idempotent: true,
      async run(_args, caller) {
        return { text: await readTodayText(caller.userId) };
      },
    });

    ctx.mcp.registerTool({
      name: "list_past_issues",
      title: "List Past Issues",
      description: "List the authenticated user's past fixed daily issues (date, issue number, item titles), newest first. Read-only; never calls any model.",
      scope: "read",
      readOnly: true,
      idempotent: true,
      input: z.object({
        limit: z.number().int().min(1).max(60).optional().describe("Maximum number of past issues to return (1-60, default 14)."),
      }),
      async run(args, caller) {
        const entries = await listPastIssues(caller.userId, { limit: args.limit ?? 14 });
        return { text: formatPastIssues(entries) };
      },
    });

    ctx.mcp.registerTool({
      name: "get_issue",
      title: "Get Issue by Date",
      description: "Read one of the authenticated user's daily issues by calendar date (YYYY-MM-DD). Read-only; never calls any model.",
      scope: "read",
      readOnly: true,
      idempotent: true,
      input: z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").describe("Issue date as YYYY-MM-DD."),
      }),
      async run(args, caller) {
        if (!isIssueDate(args.date)) return { isError: true, text: "Invalid calendar date: " + args.date + ". Use YYYY-MM-DD." };
        const issue = await readIssue(caller.userId, args.date);
        if (!issue) return { isError: true, text: "No issue found for " + args.date + "." };
        return { text: formatIssue(issue, { requestedDate: args.date }) };
      },
    });

    ctx.mcp.registerTool({
      name: "list_projects",
      title: "List Tracking Projects",
      description: "List the authenticated user's active tracking projects, including target, purpose, focus, exclusions and linked sources. Read-only; never calls any model.",
      scope: "read",
      readOnly: true,
      idempotent: true,
      async run(_args, caller) {
        return { text: formatProjects(await loadUserProjects(caller.userId)) };
      },
    });

    ctx.mcp.registerTool({
      name: "propose_project_change",
      title: "Propose Project Change",
      description: "Draft a proposal to create, update, or delete one of the authenticated user's tracking projects. Changes nothing by itself and spends no model budget; show the returned proposal to the user and call confirm_project_change only after they confirm.",
      scope: "write:projects",
      readOnly: false,
      destructive: false,
      idempotent: false,
      input: z.object({
        action: z.enum(["create", "update", "delete"]).describe("Whether to create a new project, update an existing one, or delete an existing one."),
        project: z.string().min(1).max(120).optional().describe("Existing project id or slug (required for update and delete)."),
        target: z.string().min(1).max(40).optional().describe("What the project tracks (required for create; optional for update)."),
        purpose: z.string().max(120).optional().describe("Why the user tracks it."),
        focus: z.string().max(120).optional().describe("Specific topics or angles to prioritize."),
        exclusions: z.string().max(120).optional().describe("Topics or noise to exclude."),
        sourceIds: z.array(z.string().min(1).max(80)).max(MAX_SOURCES).optional().describe("Optional list of editorial source IDs to link."),
      }),
      async run(args, caller) {
        if (args.action === "delete") {
          if (!args.project) return { isError: true, text: "project (id or slug) is required for delete." };
          const card = await proposeDelete(caller.userId, args.project);
          if (!card) return { isError: true, text: "Project not found: " + args.project + "." };
          return { text: formatProposal(card) };
        }

        let existingProjectId: string | null = null;
        let current: { target: string; purpose: string; focus: string; exclusions: string; sourceIds: string[] } | null = null;
        if (args.action === "update") {
          if (!args.project) return { isError: true, text: "project (id or slug) is required for update." };
          const access = await requireProjectOwner(caller.userId, args.project);
          if (access.kind !== "ok") return { isError: true, text: "Project not found: " + args.project + "." };
          existingProjectId = access.project.id;
          const [row] = await sql<{ target: string; purpose: string; focus: string; exclusions: string }[]>`
            SELECT target, purpose, focus, exclusions FROM tracking_projects WHERE id = ${existingProjectId} AND owner_id = ${caller.userId}`;
          const srcRows = await sql<{ source_id: string }[]>`
            SELECT source_id FROM project_sources WHERE project_id = ${existingProjectId} ORDER BY created_at, source_id`;
          current = {
            target: row!.target,
            purpose: row!.purpose,
            focus: row!.focus,
            exclusions: row!.exclusions,
            sourceIds: srcRows.map((r) => r.source_id),
          };
        }

        const target = clean(args.target, 40) || current?.target || "";
        if (!target) return { isError: true, text: "target is required when creating a project." };

        let sourceIds = current?.sourceIds ?? [];
        if (args.sourceIds !== undefined) {
          const asked = [...new Set(args.sourceIds.map((s) => s.trim()).filter(Boolean))].slice(0, MAX_SOURCES);
          if (asked.length) {
            const validRows = await sql<{ id: string }[]>`
              SELECT id FROM sources WHERE id IN ${sql(asked)} AND kind <> 'external' AND participation_mode = 'editorial'`;
            const validSet = new Set(validRows.map((r) => r.id));
            const invalid = asked.filter((id) => !validSet.has(id));
            if (invalid.length) return { isError: true, text: "Unknown or unavailable editorial source IDs: " + invalid.join(", ") + "." };
          }
          sourceIds = asked;
        }

        const payload: ProposalPayload = {
          target,
          purpose: args.purpose !== undefined ? clean(args.purpose, 120) : (current?.purpose || ("Track updates about " + target).slice(0, 120)),
          focus: args.focus !== undefined ? clean(args.focus, 120) : (current?.focus ?? ""),
          exclusions: args.exclusions !== undefined ? clean(args.exclusions, 120) : (current?.exclusions ?? ""),
          sourceIds,
        };
        const row = await newProposal(caller.userId, args.action, existingProjectId, payload);
        return { text: formatProposal(await cardOf(row)) };
      },
    });

    ctx.mcp.registerTool({
      name: "confirm_project_change",
      title: "Confirm or Cancel Project Change",
      description: "Apply (or cancel) a pending project change proposal created by propose_project_change. Only call this after the user has explicitly confirmed the proposal.",
      scope: "write:projects",
      readOnly: false,
      destructive: true,
      idempotent: false,
      input: z.object({
        proposalId: z.string().uuid().describe("The proposalId returned by propose_project_change."),
        cancel: z.boolean().optional().describe("Set true to cancel the proposal instead of applying it."),
      }),
      async run(args, caller) {
        if (args.cancel) {
          const res = await cancelProposal(caller.userId, args.proposalId);
          if (!res.ok) return { isError: true, text: res.message || "Proposal not found." };
          return { text: res.message };
        }
        const res = await confirmProposal(caller.userId, args.proposalId);
        if (!res.ok) return { isError: true, text: res.message };
        return { text: res.message + " (projectId: " + res.projectId + ")" };
      },
    });

    ctx.mcp.registerResource({
      name: "today-issue",
      title: "Today's Issue",
      description: "The authenticated user's current daily issue as Markdown.",
      uri: "topka://issue/today",
      scope: "read",
      async read(_uri, _vars, caller) {
        return { text: await readTodayText(caller.userId), mimeType: "text/markdown" };
      },
    });

    ctx.mcp.registerResource({
      name: "issue-by-date",
      title: "Issue by Date",
      description: "One of the authenticated user's fixed daily issues by calendar date (YYYY-MM-DD).",
      uri: "topka://issue/{date}",
      scope: "read",
      async list(caller) {
        const entries = await listArchive(caller.userId, sql, { limit: 30 });
        return entries.map((e) => ({
          uri: "topka://issue/" + e.date,
          name: "issue-" + e.date,
          title: "Issue " + e.date + " (No. " + e.no + ")",
        }));
      },
      async read(_uri, vars, caller) {
        const date = vars.date ?? "";
        if (!isIssueDate(date)) return null;
        const issue = await readIssue(caller.userId, date);
        if (!issue) return null;
        return { text: formatIssue(issue, { requestedDate: date }), mimeType: "text/markdown" };
      },
    });

    ctx.mcp.registerResource({
      name: "projects",
      title: "Tracking Projects",
      description: "The authenticated user's active tracking projects as Markdown.",
      uri: "topka://projects",
      scope: "read",
      async read(_uri, _vars, caller) {
        return { text: formatProjects(await loadUserProjects(caller.userId)), mimeType: "text/markdown" };
      },
    });
  },
});
