import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Services } from "@slate/core";
import { registerPrompts } from "./prompts.js";
import { registerTools } from "./tools.js";

export interface ToolEntry {
  name: string;
  description: string;
  /** Only reads; changes nothing. */
  readOnly: boolean;
  /** Deletes something for good. */
  destructive: boolean;
}

export interface PromptEntry {
  name: string;
  title: string;
  description: string;
  args: string[];
}

/**
 * The tools and prompts the slate MCP server offers, read from the same registrations the server makes, so the list
 * the UI shows never drifts from what agents get. Registering only records names and descriptions: no handler runs.
 */
export function catalog(): { tools: ToolEntry[]; prompts: PromptEntry[] } {
  const tools: ToolEntry[] = [];
  const prompts: PromptEntry[] = [];
  const recorder = {
    server: { setRequestHandler() {} },
    registerTool(name: string, config: { description?: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }) {
      tools.push({ name, description: config.description ?? "", readOnly: config.annotations?.readOnlyHint === true, destructive: config.annotations?.destructiveHint === true });
    },
    registerPrompt(name: string, config: { title?: string; description?: string; argsSchema?: Record<string, unknown> }) {
      prompts.push({ name, title: config.title ?? name, description: config.description ?? "", args: Object.keys(config.argsSchema ?? {}) });
    },
  } as unknown as McpServer;
  const services = {} as Services;
  registerTools(recorder, services);
  registerPrompts(recorder, services);
  return { tools, prompts };
}
