import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";

/** The built UI, from packages/ui/dist next to this package in the monorepo. */
export const DEFAULT_UI_DIR = fileURLToPath(new URL("../../ui/dist", import.meta.url));

const API_PREFIXES = ["/api", "/mcp", "/events", "/health"];

function isApiPath(p: string): boolean {
  return API_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}

/** Serves files from `dir` and falls back to index.html for client-side routes. */
export function serveUi(app: Hono, dir: string): void {
  const index = path.join(dir, "index.html");
  app.use("*", async (c, next) => {
    if (isApiPath(c.req.path) || (c.req.method !== "GET" && c.req.method !== "HEAD")) return next();
    return serveStatic({ root: dir })(c, next);
  });
  app.get("*", async (c, next) => {
    if (isApiPath(c.req.path)) return next();
    if (!existsSync(index)) {
      return c.text("The roadboard UI is not built. Run `pnpm -r build`, then reload.", 503);
    }
    return serveStatic({ path: index })(c, next);
  });
}
