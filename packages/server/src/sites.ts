import { type Services, parseDesign, parseSite, siteFile } from "@slate/core";
import { CDN_HOSTS, pageCsp } from "@slate/mcp";
import type { Context } from "hono";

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
  const cdn = cdns ? ` ${CDN_HOSTS.join(" ")}` : "";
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

/** Only slate's own pages may hold it in a frame: the print layout does. */
export const OWN_FRAMES = "frame-ancestors 'self'";

/** Ahead of a page's own content on paper: tells the print layout (packages/ui/src/print/PrintDesign.tsx) when it has loaded, its pictures and fonts too, which nothing outside its sandbox can see. */
const SAYS_READY = `<script>addEventListener("load", () => document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => parent.postMessage("ready to print", "*")))))</script>`;

/**
 * A web page, at /pages/<artifact>, or a design's HTML frame, at /pages/<artifact>/<frame>, as a page of its own (`?revision=n` for an earlier revision,
 * `&iteration=k` for an earlier iteration of the frame), to open in a tab: under the same kind of policy as a site, so
 * it is in an origin that is nobody's, and loads nothing from the network but what its project allows. `&print`: for the print layout, which holds it in a frame.
 */
export function servePage(c: Context, services: Services): Response {
  const revision = c.req.query("revision");
  // Sent when there is none too: another page on the machine that puts this address in a frame sees the same either way.
  const none = (why: string) => c.text(why, 404, { "Content-Security-Policy": OWN_FRAMES });
  let artifact;
  try {
    artifact = services.artifacts.get(decodeURIComponent(c.req.param("ref") ?? ""), revision ? Number(revision) : undefined);
  } catch {
    return none("No such page.");
  }
  // Decoded already; one that cannot be is taken as it is, and names no frame.
  const ref = c.req.param("frame") ?? null;
  let content: string;
  let name = artifact.title;
  if (ref === null) {
    // A web page, as it is.
    if (artifact.kind !== "html") return none("This artifact is not a web page.");
    content = artifact.content;
  } else {
    if (artifact.kind !== "design") return none("This artifact is not a design.");
    const { frames } = parseDesign(artifact.content);
    const frame = frames.find((f) => f.id === ref) ?? frames.find((f) => f.name === ref);
    if (!frame || frame.kind !== "html") return none("No such page in this design.");
    const iteration = Number(c.req.query("iteration"));
    content = Number.isInteger(iteration) && iteration >= 1 && iteration <= frame.iterations.length ? frame.iterations[iteration - 1]!.content : frame.content;
    name = frame.name;
  }
  let cdns = false;
  try {
    cdns = services.projects.get(artifact.projectId).artifactCdns;
  } catch {
    cdns = false;
  }
  const csp = `sandbox allow-scripts allow-downloads; ${pageCsp(cdns)}; ${OWN_FRAMES}`;
  const page = c.req.query("print") !== undefined ? `<!doctype html><meta charset="utf-8">${SAYS_READY}${content}` : /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype|html[\s>])/i.test(content)
    ? content
    : `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${name.replace(/[<&]/g, "")}</title></head><body>${content}</body></html>`;
  return new Response(page, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": csp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
