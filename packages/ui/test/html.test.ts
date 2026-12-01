import { describe, expect, it } from "vitest";
import { FRAME_CSP, FRAME_SANDBOX, frameCsp, frameDocument } from "../src/html";

describe("an HTML artifact's frame", () => {
  it("meets the policy before anything of the content", () => {
    const doc = frameDocument('<!-- <head> --><!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src *"></head><body><script>x()</script></body></html>');
    expect(doc.startsWith(`<!doctype html><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">`)).toBe(true);
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("<!-- <head> -->"));
  });

  it("allows inline code and data images only, and no origin of slate's", () => {
    expect(FRAME_CSP).toContain("default-src 'none'");
    expect(FRAME_CSP).toContain("connect-src 'none'");
    expect(FRAME_CSP).not.toMatch(/https?:|\*|'self'|unsafe-eval/);
    expect(FRAME_SANDBOX.split(" ")).toEqual(["allow-scripts"]);
  });

  it("with the project's CDNs allowed, loads code and fonts from those hosts only, and still connects nowhere", () => {
    const csp = frameCsp(true);
    expect(csp).toContain("script-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com");
    expect(csp).toContain("https://fonts.googleapis.com");
    expect(csp).toContain("font-src data: https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://fonts.gstatic.com");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).not.toMatch(/\*|'self'|unsafe-eval|http:/);
    expect(frameDocument("<p>x</p>", true)).toContain(csp);
    expect(frameDocument("<p>x</p>")).toContain(FRAME_CSP);
  });
});

