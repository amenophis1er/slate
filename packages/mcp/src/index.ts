import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Services } from "@roadboard/core";
import { registerPrompts } from "./prompts.js";
import { registerResources } from "./resources.js";
import { registerTools } from "./tools.js";

export interface McpServerOptions {
  version?: string;
}

export const INSTRUCTIONS = `roadboard is the user's local roadmap board. Workspaces group projects; projects hold ordered items in workflow columns (statuses).
Pass cwd (your working directory) so the current project resolves without ids. Start with get_board or get_next.
When you begin an item, move_item it to an active column; when finished, move it to review or done. Moving to done marks completion and unblocks dependents.
Put the item id in commit messages (for example a trailing \`roadboard: <item_id>\` line) so the board discovers the commits automatically. When finishing an item, pass the commit sha that completed it as move_item's commit.
delete_* tools are irreversible.`;

export function createMcpServer(services: Services, options: McpServerOptions = {}): McpServer {
  const server = new McpServer({ name: "roadboard", version: options.version ?? "0.0.0" }, { instructions: INSTRUCTIONS });
  registerTools(server, services);
  registerResources(server, services);
  registerPrompts(server, services);
  return server;
}

export { toSnake } from "./format.js";
