import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { baseUrl } from "./local.js";

export async function connectUpstream(port: number, version: string): Promise<Client> {
  const client = new Client({ name: "roadboard-stdio", version });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl(port)}/mcp`)));
  return client;
}

/**
 * An MCP server that forwards every request to the upstream client. Tool calls
 * without a cwd get this process's cwd, so the board resolves the project the
 * agent was launched in.
 */
export function createProxyServer(upstream: Client, options: { cwd: string; version: string }): Server {
  const info = upstream.getServerVersion();
  const capabilities = upstream.getServerCapabilities() ?? {};
  const instructions = upstream.getInstructions();
  const server = new Server(
    { name: info?.name ?? "roadboard", version: info?.version ?? options.version },
    { capabilities, ...(instructions ? { instructions } : {}) },
  );
  server.setRequestHandler(ListToolsRequestSchema, (req) => upstream.listTools(req.params));
  server.setRequestHandler(CallToolRequestSchema, (req) => {
    const args = { ...req.params.arguments };
    if (args.cwd === undefined) args.cwd = options.cwd;
    return upstream.callTool({ ...req.params, arguments: args });
  });
  server.setRequestHandler(ListResourcesRequestSchema, (req) => upstream.listResources(req.params));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, (req) => upstream.listResourceTemplates(req.params));
  server.setRequestHandler(ReadResourceRequestSchema, (req) => upstream.readResource(req.params));
  server.setRequestHandler(ListPromptsRequestSchema, (req) => upstream.listPrompts(req.params));
  server.setRequestHandler(GetPromptRequestSchema, (req) => upstream.getPrompt(req.params));
  return server;
}
