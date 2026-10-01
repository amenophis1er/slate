import { idSchema } from "../schemas.js";
import type { ItemDetail, LinkedItem, Project, Ref } from "../types.js";
import { type Ctx, parse } from "./context.js";
import type { ItemService } from "./items.js";
import type { ProjectService } from "./projects.js";
import type { WorkspaceService } from "./workspaces.js";

const PRIORITY = ["", "low", "medium", "high"];

function heading(level: number, text: string): string {
  return `${"#".repeat(Math.min(level, 6))} ${text}`;
}

function refLine(ref: Ref): string {
  return `- ${ref.type}: \`${ref.target}\`${ref.label ? ` (${ref.label})` : ""} [ref \`${ref.id}\`]`;
}

function linked(items: LinkedItem[]): string {
  return items.map((i) => `${i.title} (\`${i.id}\`${i.done ? ", done" : ""})`).join(", ");
}

function meta(item: ItemDetail): string {
  const parts = [`\`${item.id}\``, item.status];
  if (item.milestone) parts.push(`milestone ${item.milestone}`);
  if (item.priority > 0) parts.push(`priority ${PRIORITY[item.priority]}`);
  if (item.tags.length > 0) parts.push(item.tags.map((t) => `#${t}`).join(" "));
  if (item.blocked) parts.push("**blocked**");
  if (item.completedAt) parts.push(`completed ${item.completedAt}`);
  return parts.join(" · ");
}

export function itemMarkdown(item: ItemDetail, level = 1): string {
  const out = [heading(level, item.title), "", meta(item)];
  if (item.details) out.push("", item.details.trim());
  if (item.links.blockedBy.length > 0) out.push("", `Blocked by: ${linked(item.links.blockedBy)}`);
  if (item.links.blocks.length > 0) out.push("", `Blocks: ${linked(item.links.blocks)}`);
  if (item.links.relates.length > 0) out.push("", `Related: ${linked(item.links.relates)}`);
  if (item.refs.length > 0) out.push("", "Refs:", ...item.refs.map(refLine));
  return out.join("\n");
}

export function createExportService(_ctx: Ctx, workspaces: WorkspaceService, projects: ProjectService, items: ItemService) {
  function projectBody(project: Project, level: number): string[] {
    const out = [heading(level, project.name), "", `Path: \`${project.path}\`${project.missing ? " (missing)" : ""}`];
    if (project.archived) out.push("", "Archived.");
    if (project.description) out.push("", project.description.trim());
    if (project.milestones.length > 0) out.push("", `Milestones: ${project.milestones.join(", ")}`);
    const board = items.board({ projectId: project.id, includeDone: true });
    for (const column of board.columns) {
      out.push("", heading(level + 1, `${column.label} (${column.items.length})`));
      for (const summary of column.items) out.push("", itemMarkdown(items.get(summary.id), level + 2));
    }
    return out;
  }

  function project(projectId: string): string {
    return `${projectBody(projects.get(parse(idSchema, projectId)), 1).join("\n")}\n`;
  }

  function workspace(workspaceId: string): string {
    const ws = workspaces.get(parse(idSchema, workspaceId));
    const out = [heading(1, ws.name), "", `Root: \`${ws.rootPath}\`${ws.missing ? " (missing)" : ""}`];
    for (const p of projects.list({ workspaceId: ws.id })) out.push("", ...projectBody(p, 2));
    return `${out.join("\n")}\n`;
  }

  function item(itemId: string): string {
    return `${itemMarkdown(items.get(itemId))}\n`;
  }

  return { project, workspace, item };
}

export type ExportService = ReturnType<typeof createExportService>;
