import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Artifact, Services } from "@slate/core";
import { createMcpServer, findBrowser, wrongBrowser } from "@slate/mcp";
import { Hono } from "hono";
import { agentsInfo } from "./agents.js";
import { createApi, handleError } from "./api.js";
import { designKitZip } from "./kit.js";
import { artifactPdf, printHeaders } from "./print.js";
import { eventStream } from "./events.js";
import { servePage, serveSite } from "./sites.js";
import { DEFAULT_UI_DIR, serveUi } from "./static.js";
import type { UpdateChecker } from "./update-check.js";
import { type Updater, claimUpdateRun, newUpdateRun, readUpdateRun, updateLogPath, writeUpdateRun } from "./update-run.js";

export interface AppOptions {
  services: Services;
  port: number;
  version: string;
  startedAt?: number;
  /** Directory of the built UI; defaults to the packaged dist/ui or packages/ui/dist in the monorepo. */
  uiDir?: string;
  /** Daily update check; health reports no update when absent. */
  updates?: UpdateChecker;
  /** Installs a newer version when the user's page asks for it. */
  updater?: Updater | null;
  /** Where the last update is kept ($SLATE_HOME). */
  slateHome?: string;
  /** Home directory whose Claude Code setup /api/agents reports; the user's own by default. */
  home?: string;
}

function forbidden(message: string) {
  return { error: { code: "forbidden", message } };
}

export function createApp({ services, port, version, startedAt = Date.now(), uiDir = DEFAULT_UI_DIR, updates, updater, slateHome, home }: AppOptions): Hono {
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

  const updateNow = () => {
    const status = updates?.status() ?? { latestVersion: null, updateAvailable: false };
    let installed = version;
    try {
      installed = updater?.installed() ?? version;
    } catch {
      // the package is being replaced
    }
    const run = updates && slateHome ? readUpdateRun(slateHome) : null;
    return { version, installed, ...status, run, ...(slateHome ? { log: updateLogPath(slateHome) } : {}) };
  };
  app.get("/api/update", (c) => c.json(updateNow()));
  let starting = false;
  const running = { error: { code: "conflict", message: "an update is running already" } };
  app.post("/api/update", async (c) => {
    // A browser names the origin of the page that asks, and the check above lets in none but slate's own; a frame of an
    // artifact or a site has none. Whoever names none is no page: they have `slate upgrade`.
    if (!c.req.header("origin")) return c.json(forbidden("only slate's own page can start an update; elsewhere run `slate upgrade`"), 403);
    const { installed, latestVersion, updateAvailable, run } = updateNow();
    if (installed !== version) return c.json({ error: { code: "conflict", message: `slate ${installed} is installed already; run \`slate restart\`` } }, 409);
    if (!updateAvailable || !latestVersion || !slateHome) return c.json({ error: { code: "conflict", message: "there is no newer version to install" } }, 409);
    if (starting || run?.state === "running") return c.json(running, 409);
    starting = true;
    try {
      const steps = updater ? await updater.byHand() : ["slate upgrade"];
      if (steps) return c.json({ started: false, steps });
      const next = newUpdateRun(version, latestVersion);
      // One may have begun in a terminal while that was looked up.
      if (!claimUpdateRun(slateHome, next)) return c.json(running, 409);
      try {
        await updater!.launch(next.id);
      } catch (err) {
        writeUpdateRun(slateHome, { ...next, state: "failed", finishedAt: new Date().toISOString(), error: `The update could not be started: ${err instanceof Error ? err.message : String(err)}` });
      }
      // Told here, as the server may be gone before it is asked.
      return c.json({ started: true, run: readUpdateRun(slateHome) }, 202);
    } finally {
      starting = false;
    }
  });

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
    const cdns = (artifact: Artifact) => services.projects.get(artifact.projectId).artifactCdns;
    const server = createMcpServer(services, {
      version,
      baseUrl: `http://127.0.0.1:${port}`,
      pdf: (artifact, { chosen }) => artifactPdf(artifact, { chosen, cdns: cdns(artifact) }, uiDir),
      kit: (artifact, { chosen }) => designKitZip(artifact, { chosen, cdns: cdns(artifact) }),
    });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    // Whoever asked is gone: closing ends what still runs for it, such as a wait that would take a wake-up.
    const { signal } = c.req.raw;
    const gone = new Promise<Response>((resolve) => signal.addEventListener("abort", () => (void server.close(), resolve(new Response(null, { status: 499 }))), { once: true }));
    try {
      return await Promise.race([transport.handleRequest(c.req.raw), gone]);
    } finally {
      await server.close();
    }
  });

  app.onError(handleError);
  // Read as the page reads it: Hono's query() takes "artifact" and "%61rtifact" for two different names.
  serveUi(app, uiDir, { "print.html": (c) => printHeaders(services, new URL(c.req.url).searchParams.get("artifact") ?? "") });
  return app;
}
