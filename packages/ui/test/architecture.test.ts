import { describe, expect, it } from "vitest";
import { joinPath, pathLabel, resolveDocLink } from "../src/architecture";

describe("architecture links", () => {
  it("joins relative paths and resolves dot segments", () => {
    expect(joinPath("docs/architecture", "../../packages/core/")).toBe("packages/core/");
    expect(joinPath("docs/architecture", "../../packages/ui/index.html")).toBe("packages/ui/index.html");
    expect(joinPath("docs/architecture", "./facts.json")).toBe("docs/architecture/facts.json");
    expect(joinPath("docs/architecture", "../../../outside.ts")).toBe("../outside.ts");
  });

  it("resolves links relative to docs/architecture", () => {
    const views = ["system", "packages", "flow-move-item"];
    expect(resolveDocLink("../../packages/cli/src/arch.ts#L7", views)).toEqual({ kind: "path", path: "packages/cli/src/arch.ts", line: 7 });
    expect(resolveDocLink("../../packages/core/", views)).toEqual({ kind: "path", path: "packages/core/", line: null });
    expect(resolveDocLink("facts.json", views)).toEqual({ kind: "path", path: "docs/architecture/facts.json", line: null });
    expect(resolveDocLink("packages.md", views)).toEqual({ kind: "view", name: "packages" });
    expect(resolveDocLink("./system.md#nodes", views)).toEqual({ kind: "view", name: "system" });
    expect(resolveDocLink("components.md", views)).toEqual({ kind: "path", path: "docs/architecture/components.md", line: null });
    expect(resolveDocLink("../../a%20b.ts#L3-9", views)).toEqual({ kind: "path", path: "a b.ts", line: 3 });
    expect(resolveDocLink("https://example.com/x", views)).toEqual({ kind: "external", url: "https://example.com/x" });
    expect(resolveDocLink("#steps", views)).toEqual({ kind: "anchor" });
  });

  it("labels a path with its line the way editors take it", () => {
    expect(pathLabel({ path: "src/a.ts", line: 22 })).toBe("src/a.ts:22");
    expect(pathLabel({ path: "packages/core/", line: null })).toBe("packages/core/");
  });
});
