import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema, type Tool, type ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

export interface ToolDefinition {
  name: string;
  description: string;
  shape: z.ZodRawShape;
  annotations: ToolAnnotations;
}

/** A JSON schema without what tells an agent nothing: the dialect, the bound every z.int() gets, and that a text it gives is not empty. */
function trimmed(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(trimmed);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k, v]) => !(k === "$schema" && typeof v === "string") && !(k === "maximum" && v === Number.MAX_SAFE_INTEGER) && !(k === "minimum" && v === Number.MIN_SAFE_INTEGER) && !(k === "minLength" && v === 1))
      .map(([k, v]) => [k, trimmed(v)]),
  );
}

/**
 * Answers tools/list with short definitions, in place of the SDK's: a client may load all of them into every
 * session. Only the listing changes; calls are still checked against the full schemas the tools registered.
 */
export function listTrimmedTools(server: McpServer, definitions: ToolDefinition[]): void {
  // Made when asked for: the server is built anew for each request, and most are calls.
  const list = () => definitions.map(({ name, description, shape, annotations }) => ({
    name,
    description,
    inputSchema: trimmed(z.toJSONSchema(z.object(shape), { target: "draft-7", io: "input" })) as Tool["inputSchema"],
    annotations,
  }));
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: list() }));
}
