import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GetPromptResult } from "@modelcontextprotocol/sdk/types.js";
import { RoadboardError, type Services } from "@roadboard/core";
import { z } from "zod";

function userMessage(text: string): GetPromptResult {
  return { messages: [{ role: "user", content: { type: "text", text } }] };
}

function line(item: { id: string; title: string }, project: string): string {
  return `- ${item.title} (\`${item.id}\`, ${project})`;
}

export function statusReportData(services: Services, workspaceId: string | undefined, since: string): string {
  const projects = services.projects.list(workspaceId ? { workspaceId } : {});
  const sections = { inMotion: [] as string[], toTest: [] as string[], blocked: [] as string[], done: [] as string[] };
  for (const p of projects) {
    for (const column of services.items.board({ projectId: p.id, includeDone: true }).columns) {
      for (const summary of column.items) {
        if (column.kind === "done") {
          const item = services.items.get(summary.id);
          if (item.completedAt && item.completedAt >= since) sections.done.push(line(item, p.name));
          continue;
        }
        if (summary.blocked) sections.blocked.push(line(summary, p.name));
        if (column.kind === "active") sections.inMotion.push(line(summary, p.name));
        if (column.kind === "review") sections.toTest.push(line(summary, p.name));
      }
    }
  }
  const block = (title: string, rows: string[]) => [`## ${title}`, "", ...(rows.length ? rows : ["(none)"]), ""];
  return [
    ...block("In motion", sections.inMotion),
    ...block("To test", sections.toTest),
    ...block("Blocked", sections.blocked),
    ...block(`Done since ${since}`, sections.done),
  ].join("\n");
}

export function registerPrompts(server: McpServer, services: Services): void {
  server.registerPrompt(
    "plan_phase",
    {
      title: "Plan a phase",
      description: "Review the backlog and propose an ordered set of items for a milestone, with dependencies, then add them.",
      argsSchema: { project_id: z.string().describe("Project id"), milestone: z.string().describe("Milestone to plan, e.g. v1") },
    },
    ({ project_id, milestone }) => {
      const board = services.export.project(project_id);
      return userMessage(
        [
          `Plan the "${milestone}" milestone for this project.`,
          "",
          "1. Review the current board below, especially backlog items and anything already tagged with this milestone.",
          `2. Propose an ordered list of items that together deliver "${milestone}". For each: a title, a short details body with acceptance criteria, and which other items it depends on.`,
          "3. Show me the proposal and wait for my confirmation before writing anything.",
          `4. Once confirmed, create new items with add_items (project_id ${project_id}, milestone "${milestone}"), set milestone on reused existing items with update_item, and record dependencies with link_items kind "blocks" (blocker as from_id).`,
          "5. Finish by calling get_next to show what should be picked up first.",
          "",
          "Current board:",
          "",
          board,
        ].join("\n"),
      );
    },
  );

  server.registerPrompt(
    "status_report",
    {
      title: "Status report",
      description: "Summarize what is in motion, to test, blocked, and done since a date, across projects.",
      argsSchema: {
        workspace_id: z.string().optional().describe("Limit to one workspace; all workspaces when omitted"),
        since: z.string().describe("ISO date, e.g. 2026-09-01"),
      },
    },
    ({ workspace_id, since }) => {
      if (Number.isNaN(Date.parse(since))) throw new RoadboardError("invalid_argument", `since is not a date: ${since}`);
      const sinceIso = new Date(since).toISOString();
      return userMessage(
        [
          `Write a concise status report${workspace_id ? "" : " across all workspaces"} covering work since ${since}.`,
          "Group by project. Lead with what shipped, then what is in motion and waiting for testing, then what is blocked and by what (use get_item on blocked items to name their blockers). Keep it short and factual.",
          "",
          statusReportData(services, workspace_id || undefined, sinceIso),
        ].join("\n"),
      );
    },
  );
}
