import { describe, expect, it } from "vitest";
import { FRAME_CSP, FRAME_SANDBOX, frameDocument } from "../src/html";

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
});
