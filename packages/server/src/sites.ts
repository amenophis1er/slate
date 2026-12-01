import { type Services, parseSite, siteFile } from "@slate/core";
import type { Context } from "hono";

const CDNS = ["https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net", "https://unpkg.com"];

/**
 * A site artifact's files, at /sites/<artifact>/<path> (and an earlier revision's at /sites/<artifact>@<revision>/).
 * Each response carries a policy that sandboxes it, so the page is in an origin that is nobody's even when opened in
 * a tab of its own: it cannot read slate's API (no CORS), nor write to it (an opaque origin is refused). It loads only
 * its own files (and, when its project allows, the public CDNs and Google Fonts), and may fetch only its own files.
 */
export function serveSite(c: Context, services: Services): Response {
  const ref = decodeURIComponent(c.req.param("ref") ?? "");
  const at = /^(.+)@(\d+)$/.exec(ref);
  let artifact;
  try {
    artifact = services.artifacts.get(at ? at[1]! : ref, at ? Number(at[2]) : undefined);
  } catch {
    return c.text("No such site.", 404);
  }
  if (artifact.kind !== "site") return c.text("This artifact is not a site.", 404);
  const pathname = new URL(c.req.url).pathname;
  const segment = /^\/sites\/([^/]+)/.exec(pathname)![1]!;
  const prefix = `/sites/${segment}/`;
  const path = decodeURIComponent(pathname.slice(prefix.length - 1));
  const file = siteFile(parseSite(artifact.content), path);
  if (!file) return c.text("No such file in this site.", 404, { "Cache-Control": "no-store" });

  const origin = `http://${c.req.header("host")}`;
  const own = `${origin}${prefix}`;
  let cdns = false;
  try {
    cdns = services.projects.get(artifact.projectId).artifactCdns;
  } catch {
    cdns = false;
  }
  const cdn = cdns ? ` ${CDNS.join(" ")}` : "";
  const csp = [
    // Downloads too: a kit's page may offer its files.
    "sandbox allow-scripts allow-downloads",
    "default-src 'none'",
    `script-src 'unsafe-inline' ${own}${cdn}`,
    `style-src 'unsafe-inline' ${own}${cdn}${cdns ? " https://fonts.googleapis.com" : ""}`,
    `img-src data: blob: ${own}${cdn}`,
    `font-src data: ${own}${cdn}${cdns ? " https://fonts.gstatic.com" : ""}`,
    `media-src data: blob: ${own}`,
    `connect-src ${own}`,
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors http://127.0.0.1:${new URL(origin).port} http://localhost:${new URL(origin).port}`,
  ].join("; ");
  return new Response(file.body, {
    headers: {
      "Content-Type": file.type,
      "Content-Security-Policy": csp,
      // A module script or a fetch from the page's opaque origin needs CORS, for its own files only.
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "cross-origin",
    },
  });
}
