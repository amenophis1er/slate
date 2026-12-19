import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = (p: string) => fileURLToPath(new URL(p, import.meta.url));

describe("tokens.css", () => {
  it("carries every token from tokens.json, with colors resolved to Strata roles", () => {
    execFileSync(process.execPath, [root("../scripts/tokens.mjs")]);
    const css = readFileSync(root("../src/styles/tokens.css"), "utf8");
    const tokens = JSON.parse(readFileSync(root("../../../docs/design/tokens.json"), "utf8"));
    for (const t of [...tokens.color.tokens, ...tokens.shadow.tokens]) {
      expect(css).toContain(`--${t.name}: ${t.value};`);
      expect(t.value).toMatch(/var\(--st-/);
      expect(t.value).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
    for (const t of [...tokens.spacing.tokens, ...tokens.radius.tokens, ...tokens.layout.tokens]) expect(css).toContain(`--${t.name}: ${t.value};`);
    expect(css).toContain("--type-label: 550 14px/20px var(--font-sans);");
    expect(css).toContain("--font-sans: var(--st-font);");
  });

  it("loads after the vendored Strata stylesheet, which defines the roles", () => {
    const main = readFileSync(root("../src/main.tsx"), "utf8");
    expect(main.indexOf("vendor/strata/styles.css")).toBeGreaterThan(-1);
    expect(main.indexOf("vendor/strata/styles.css")).toBeLessThan(main.indexOf("styles/tokens.css"));
  });
});
