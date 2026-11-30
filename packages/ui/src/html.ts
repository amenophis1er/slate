/**
 * What an HTML artifact's page may load: nothing from the network. Its scripts and styles are inline, its images and
 * fonts are data: (or blob:) URIs, and it can connect, submit and embed nowhere.
 */
export const FRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/** The frame's sandbox: scripts run, in an origin of their own that is nobody's (no `allow-same-origin`), and nothing else. */
export const FRAME_SANDBOX = "allow-scripts";

/**
 * The document put in the frame: the policy first, then the artifact's HTML. The policy is the first thing the parser
 * meets, ahead of anything the content could say (a `<head>` of its own, a comment, a doctype), so nothing in the
 * content runs or loads before it holds. A doctype in the content is then ignored, and ours gives standards mode.
 */
export function frameDocument(content: string): string {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"><meta charset="utf-8">${content}`;
}
