/** The public CDNs a project may let its pages load code, styles, images and fonts from (off by default). */
export const CDN_HOSTS = ["https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net", "https://unpkg.com"];
/** Google Fonts: its stylesheets, and the font files they point to. */
export const FONT_STYLES = "https://fonts.googleapis.com";
export const FONT_FILES = "https://fonts.gstatic.com";

/**
 * What an HTML artifact's page may load. By default nothing from the network: its scripts and styles are inline, its
 * images and fonts are data: (or blob:) URIs, and it can connect, submit and embed nowhere. With `cdns` (the project
 * allows it), scripts, styles, images and fonts may also come from the CDNs above and Google Fonts; it still connects,
 * submits and embeds nowhere, and nothing may come from anywhere else.
 */
export function frameCsp(cdns = false): string {
  const cdn = cdns ? ` ${CDN_HOSTS.join(" ")}` : "";
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline'${cdn}`,
    `style-src 'unsafe-inline'${cdn}${cdns ? ` ${FONT_STYLES}` : ""}`,
    `img-src data: blob:${cdn}`,
    `font-src data:${cdn}${cdns ? ` ${FONT_FILES}` : ""}`,
    "media-src data: blob:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}

/** The policy with no network, as most frames have it. */
export const FRAME_CSP = frameCsp(false);

/** The frame's sandbox: scripts run, in an origin of their own that is nobody's (no `allow-same-origin`), and nothing else. */
export const FRAME_SANDBOX = "allow-scripts";

/**
 * The document put in the frame: the policy first, then the artifact's HTML. The policy is the first thing the parser
 * meets, ahead of anything the content could say (a `<head>` of its own, a comment, a doctype), so nothing in the
 * content runs or loads before it holds. A doctype in the content is then ignored, and ours gives standards mode.
 */
export function frameDocument(content: string, cdns = false): string {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${frameCsp(cdns)}"><meta charset="utf-8">${content}`;
}
