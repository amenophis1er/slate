import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = (p: string) => fileURLToPath(new URL(p, import.meta.url));

describe("tokens.css", () => {
  it("carries every token from the design system, light on :root and dark in both guards", () => {
    execFileSync(process.execPath, [root("../scripts/tokens.mjs")]);
    const css = readFileSync(root("../src/styles/tokens.css"), "utf8");
    const tokens = JSON.parse(readFileSync(root("../../../docs/design/tokens.json"), "utf8"));
    const [light, media, forced] = css.split(/@media \(prefers-color-scheme: dark\)|:root\[data-theme="dark"\]/);
    for (const t of tokens.color.tokens) {
      expect(light).toContain(`--${t.name}: ${t.value.light};`);
      expect(media).toContain(`--${t.name}: ${t.value.dark};`);
      expect(forced).toContain(`--${t.name}: ${t.value.dark};`);
    }
    for (const t of [...tokens.spacing.tokens, ...tokens.radius.tokens, ...tokens.layout.tokens]) expect(light).toContain(`--${t.name}: ${t.value};`);
    expect(media).toContain(':root:not([data-theme="light"])');
    expect(css).toContain("--type-label: 500 11px/14px var(--font-sans);");
    expect(forced).toContain("color-scheme: dark;");
  });
});
