import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Services } from "@slate/core";
import { createMcpServer, findBrowser, wrongBrowser } from "@slate/mcp";
import { Hono } from "hono";
import { agentsInfo } from "./agents.js";
import { createApi, handleError } from "./api.js";
import { artifactPdf, printHeaders } from "./print.js";
import { eventStream } from "./events.js";
import { servePage, serveSite } from "./sites.js";
import { DEFAULT_UI_DIR, serveUi } from "./static.js";
import type { UpdateChecker } from "./update-check.js";

export interface AppOptions {
  services: Services;
  port: number;
  version: string;
  startedAt?: number;
  /** Directory of the built UI; defaults to the packaged dist/ui or packages/ui/dist in the monorepo. */
  uiDir?: string;
  /** Daily update check; health reports no update when absent. */
  updates?: UpdateChecker;
  /** Home directory whose Claude Code setup /api/agents reports; the user's own by default. */
  home?: string;
}

function forbidden(message: string) {
  return { error: { code: "forbidden", message } };
}

export function createApp({ services, port, version, startedAt = Date.now(), uiDir = DEFAULT_UI_DIR, updates, home }: AppOptions): Hono {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([...hosts].map((h) => `http://${h}`));
  const app = new Hono();

  // DNS-rebinding and cross-origin protection: only our own host and origin may talk to us.
  app.use("*", async (c, next) => {
    const host = c.req.header("host");
    if (!host || !hosts.has(host)) return c.json(forbidden(`host '${host ?? ""}' is not allowed`), 403);
    const origin = c.req.header("origin");
    // A site's page is in an opaque origin ("null"); it may read its own files, and nothing else here.
    const siteRead = origin === "null" && (c.req.method === "GET" || c.req.method === "HEAD") && c.req.path.startsWith("/sites/");
    if (origin !== undefined && !origins.has(origin) && !siteRead) return c.json(forbidden(`origin '${origin}' is not allowed`), 403);
    await next();
  });

  const health = () => ({
    ok: true,
    version,
    port,
    schemaVersion: services.store.schemaVersion,
    pid: process.pid,
    uptime: Math.round((Date.now() - startedAt) / 1000),
    // What draws HTML frames: looked for each time, so one just installed is there at once.
    browser: findBrowser(),
    browserSetTo: wrongBrowser(),
    ...(updates?.status() ?? { latestVersion: null, updateAvailable: false }),
  });
  app.get("/health", (c) => c.json(health()));
  app.get("/api/health", (c) => c.json(health()));

  app.get("/api/agents", (c) => c.json(agentsInfo(home)));
  const api = createApi(services, uiDir);
  app.route("/api", api);
  app.get("/events", (c) => eventStream(c, services));
  app.get("/sites/:ref", (c) => c.redirect(`/sites/${c.req.param("ref")}/`, 301));
  app.get("/sites/:ref/*", (c) => serveSite(c, services));
  app.get("/pages/:ref", (c) => servePage(c, services));
  app.get("/pages/:ref/:frame", (c) => servePage(c, services));

  // Stateless streamable HTTP: a fresh MCP server per request over the shared services.
  // No server-initiated messages exist in stateless mode, so there is no GET stream and no session to DELETE.
  app.on(["GET", "DELETE"], "/mcp", (c) =>
    c.json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null }, 405, { Allow: "POST" }),
  );
  app.post("/mcp", async (c) => {
    const server = createMcpServer(services, { version, baseUrl: `http://127.0.0.1:${port}`, pdf: (artifact, { chosen }) => artifactPdf(artifact, { chosen, cdns: services.projects.get(artifact.projectId).artifactCdns }, uiDir) });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      await server.close();
    }
  });

  app.onError(handleError);
  // Read as the page reads it: Hono's query() takes "artifact" and "%61rtifact" for two different names.
  serveUi(app, uiDir, { "print.html": (c) => printHeaders(services, new URL(c.req.url).searchParams.get("artifact") ?? "") });
  return app;
}
