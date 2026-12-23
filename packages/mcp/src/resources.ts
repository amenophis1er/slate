import { type McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ReadResourceResult } from "@modelcontextprotocol/sdk/types.js";
import { SlateError, type Services } from "@slate/core";

function markdown(uri: URL, text: string): ReadResourceResult {
  return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
}

function variable(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export function workspacesIndex(services: Services): string {
  const out = ["# Workspaces"];
  const workspaces = services.workspaces.list();
  if (workspaces.length === 0) out.push("", "No workspaces yet. Create one with create_workspace.");
  for (const ws of workspaces) {
    out.push("", `## ${ws.name}`, "", `\`${ws.id}\` · root \`${ws.rootPath}\`${ws.missing ? " (missing)" : ""}`, "");
    const projects = services.projects.list({ workspaceId: ws.id, includeArchived: true });
    if (projects.length === 0) out.push("No projects registered. Use scan_workspace and create_project.");
    for (const p of projects) {
      const open = services.items.list({ projectId: p.id, limit: 1000 }).length;
      const flags = [p.archived ? "archived" : "", p.missing ? "missing" : ""].filter(Boolean).join(", ");
      out.push(`- **${p.name}** \`${p.id}\` · ${p.noRepository ? "no repository" : `\`${p.path}\``} · ${open} open item${open === 1 ? "" : "s"}${flags ? ` (${flags})` : ""}`);
    }
  }
  return `${out.join("\n")}\n`;
}

export function registerResources(server: McpServer, services: Services): void {
  server.registerResource(
    "workspaces",
    "slate://workspaces",
    { title: "Workspaces", description: "Markdown index of all workspaces and their projects.", mimeType: "text/markdown" },
    (uri) => markdown(uri, workspacesIndex(services)),
  );

  server.registerResource(
    "project",
    new ResourceTemplate("slate://project/{id}", {
      list: () => ({
        resources: services.projects.list().map((p) => ({ uri: `slate://project/${p.id}`, name: p.name, mimeType: "text/markdown" })),
      }),
    }),
    {
      title: "Project board",
      description: "The whole picture for one project as a board file (the export_board format): columns, items, milestones, refs, blockers.",
      mimeType: "text/markdown",
    },
    (uri, vars) => markdown(uri, services.export.project(variable(vars.id))),
  );

  server.registerResource(
    "item",
    new ResourceTemplate("slate://project/{id}/item/{itemId}", { list: undefined }),
    { title: "Item", description: "One item as markdown: details, refs, links.", mimeType: "text/markdown" },
    (uri, vars) => {
      const item = services.items.get(variable(vars.itemId));
      if (item.projectId !== variable(vars.id)) {
        throw new SlateError("not_found", `item ${item.id} is not in project ${variable(vars.id)}`);
      }
      return markdown(uri, services.export.item(item.id));
    },
  );
}
