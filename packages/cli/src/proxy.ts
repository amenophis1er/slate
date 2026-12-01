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
  const client = new Client({ name: "slate-stdio", version });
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
    { name: info?.name ?? "slate", version: info?.version ?? options.version },
    // The proxy says when the daemon's tools change (see watchTools), so the client asks for them again.
    { capabilities: { ...capabilities, tools: { ...capabilities.tools, listChanged: true } }, ...(instructions ? { instructions } : {}) },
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

/** How often the proxy checks whether the daemon's tools changed. */
export const TOOLS_CHECK_MS = 30_000;

/**
 * Tells the client when the daemon's tools change: an agent session started before slate was upgraded otherwise keeps
 * the old list (an artifact kind or a tool it does not know) until it is restarted. The list is compared every
 * `everyMs`; a change sends `notifications/tools/list_changed`, after which the client lists the tools again. A daemon
 * that does not answer is skipped. Returns the stop function.
 */
export function watchTools(server: Server, upstream: Pick<Client, "listTools">, everyMs = TOOLS_CHECK_MS): () => void {
  let known: string | null = null;
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = JSON.stringify((await upstream.listTools()).tools);
      if (known !== null && now !== known) await server.sendToolListChanged();
      known = now;
    } catch {
      // the daemon is restarting, or the client has gone: the next check will tell
    } finally {
      busy = false;
    }
  };
  void check();
  const timer = setInterval(() => void check(), everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
