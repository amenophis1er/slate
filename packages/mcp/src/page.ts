/**
 * The policy an HTML artifact's page runs under when slate serves or draws it. The same text as the UI's
 * `frameCsp` (packages/ui/src/html.ts), which cannot import from here; a test holds the two together.
 */

/** The public CDNs a project may let its pages load code, styles, images and fonts from (off by default). */
export const CDN_HOSTS = ["https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net", "https://unpkg.com"];
/** Google Fonts: its stylesheets, and the font files they point to. */
export const FONT_HOSTS = ["https://fonts.googleapis.com", "https://fonts.gstatic.com"];

export function pageCsp(cdns: boolean): string {
  const cdn = cdns ? ` ${CDN_HOSTS.join(" ")}` : "";
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline'${cdn}`,
    `style-src 'unsafe-inline'${cdn}${cdns ? ` ${FONT_HOSTS[0]}` : ""}`,
    `img-src data: blob:${cdn}`,
    `font-src data:${cdn}${cdns ? ` ${FONT_HOSTS[1]}` : ""}`,
    "media-src data: blob:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}
