/** How an MCP client reaches this server; mirrors the CLI's startup lines. */

export const DEFAULT_PORT = 4848;

interface Where {
  protocol: string;
  hostname: string;
  port: string;
}

/** The port the UI was served from; an empty location port means the protocol default. */
export function portOf(where: Where): number {
  if (where.port) return Number(where.port);
  return where.protocol === "https:" ? 443 : 80;
}

/** The command that registers slate with every coding agent it finds; `--port` only off the default port. */
export function connectAllCommand(port: number = DEFAULT_PORT): string {
  return `slate connect${port === DEFAULT_PORT ? "" : ` --port ${port}`}`;
}

/** The `claude mcp add` command for slate's stdio proxy; `--port` only off the default port. */
export function connectCommand(port: number = DEFAULT_PORT): string {
  return `claude mcp add --scope user slate -- slate mcp${port === DEFAULT_PORT ? "" : ` --port ${port}`}`;
}

/** The `mcpServers` JSON most other MCP clients accept. */
export function mcpServersJson(port: number = DEFAULT_PORT): string {
  const args = port === DEFAULT_PORT ? ["mcp"] : ["mcp", "--port", String(port)];
  return JSON.stringify({ mcpServers: { slate: { command: "slate", args } } });
}

/** The streamable HTTP endpoint on the host the UI was served from, on the server's port. */
export function mcpHttpUrl(where: Where, port: number = portOf(where)): string {
  return `${where.protocol}//${where.hostname}:${port}/mcp`;
}

/**
 * The port MCP clients should use: the server's own, as reported by /health,
 * else the page's. The two differ behind the Vite dev proxy.
 */
export function serverPort(where: Where, health?: { port?: number }): number {
  return health?.port ?? portOf(where);
}
