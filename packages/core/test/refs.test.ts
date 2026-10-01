import { symlinkSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_REF_BYTES } from "../src/index.js";
import { codeOf, errorOf, setup, tempDir, write } from "./helpers.js";

describe("refs", () => {
  it("adds and normalizes each type", () => {
    const { add, services, project } = setup();
    const item = add("x");
    const ref = (type: "file" | "url" | "commit" | "pr", target: string) => services.refs.add({ itemId: item.id, type, target }).target;
    expect(ref("file", "docs/plan.md")).toBe("docs/plan.md");
    expect(ref("file", path.join(project.path, "docs", "abs.md"))).toBe("docs/abs.md");
    expect(ref("file", "./docs/../docs/dot.md")).toBe("docs/dot.md");
    expect(ref("url", "https://example.com/a")).toBe("https://example.com/a");
    expect(ref("commit", "ABCDEF1")).toBe("abcdef1");
    expect(ref("pr", "#42")).toBe("42");
    expect(ref("pr", "https://github.com/o/r/pull/42")).toBe("https://github.com/o/r/pull/42");
    expect(services.items.get(item.id).refs).toHaveLength(7);
  });

  it("rejects malformed targets", () => {
    const { add, services } = setup();
    const item = add("x");
    const code = (type: "file" | "url" | "commit" | "pr", target: string) => codeOf(() => services.refs.add({ itemId: item.id, type, target }));
    expect(code("url", "ftp://example.com")).toBe("invalid_argument");
    expect(code("commit", "zzz")).toBe("invalid_argument");
    expect(code("pr", "abc")).toBe("invalid_argument");
    expect(code("file", ".")).toBe("invalid_argument");
  });

  it("sandboxes file refs: traversal, absolute paths and symlink escapes", () => {
    const { add, services, project } = setup();
    const item = add("x");
    const outside = tempDir();
    write(path.join(outside, "secret.txt"), "secret");
    symlinkSync(path.join(outside, "secret.txt"), path.join(project.path, "leak.txt"));
    symlinkSync(outside, path.join(project.path, "leakdir"));
    const code = (target: string) => codeOf(() => services.refs.add({ itemId: item.id, type: "file", target }));
    expect(code("../outside.txt")).toBe("sandbox");
    expect(code(path.join(outside, "secret.txt"))).toBe("sandbox");
    expect(code("leak.txt")).toBe("sandbox");
    expect(code("leakdir/secret.txt")).toBe("sandbox");
    expect(code("leakdir/not-yet.txt")).toBe("sandbox");
  });

  it("read distinguishes ok, missing, binary and too_large", () => {
    const { add, services, project } = setup();
    const item = add("x");
    const ref = (target: string) => services.refs.add({ itemId: item.id, type: "file", target }).id;
    write(path.join(project.path, "docs", "plan.md"), "# Plan\n");
    write(path.join(project.path, "bin.dat"), Buffer.from([1, 2, 0, 3]));
    write(path.join(project.path, "latin1.txt"), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    write(path.join(project.path, "big.txt"), "x".repeat(MAX_REF_BYTES + 1));
    write(path.join(project.path, "edge.txt"), "y".repeat(MAX_REF_BYTES));
    expect(services.refs.read(ref("docs/plan.md"))).toMatchObject({ state: "ok", content: "# Plan\n", size: 7 });
    expect(services.refs.read(ref("nope.md"))).toMatchObject({ state: "missing" });
    expect(services.refs.read(ref("bin.dat"))).toMatchObject({ state: "binary", size: 4 });
    expect(services.refs.read(ref("latin1.txt"))).toMatchObject({ state: "binary" });
    expect(services.refs.read(ref("edge.txt"))).toMatchObject({ state: "ok", size: MAX_REF_BYTES });
    const err = errorOf(() => services.refs.read(ref("big.txt")));
    expect(err.code).toBe("too_large");
    expect(err.data).toEqual({ size: MAX_REF_BYTES + 1, limit: MAX_REF_BYTES });
  });

  it("read re-checks the sandbox when a file is swapped for an escaping symlink later", () => {
    const { add, services, project } = setup();
    const item = add("x");
    const id = services.refs.add({ itemId: item.id, type: "file", target: "later.md" }).id;
    const outside = tempDir();
    write(path.join(outside, "secret.md"), "secret");
    symlinkSync(path.join(outside, "secret.md"), path.join(project.path, "later.md"));
    expect(codeOf(() => services.refs.read(id))).toBe("sandbox");
  });

  it("read allows symlinks that stay inside the project", () => {
    const { add, services, project } = setup();
    const item = add("x");
    write(path.join(project.path, "real.md"), "inside");
    symlinkSync(path.join(project.path, "real.md"), path.join(project.path, "alias.md"));
    const id = services.refs.add({ itemId: item.id, type: "file", target: "alias.md" }).id;
    expect(services.refs.read(id)).toMatchObject({ state: "ok", content: "inside" });
  });

  it("read rejects non-file refs and directories; remove emits", () => {
    const { add, services, project, events } = setup();
    const item = add("x");
    const url = services.refs.add({ itemId: item.id, type: "url", target: "https://a.dev" });
    expect(codeOf(() => services.refs.read(url.id))).toBe("invalid_argument");
    write(path.join(project.path, "dir", "f.md"), "f");
    const dir = services.refs.add({ itemId: item.id, type: "file", target: "dir" });
    expect(codeOf(() => services.refs.read(dir.id))).toBe("invalid_argument");
    services.refs.remove(url.id);
    expect(events.at(-1)).toMatchObject({ type: "ref.removed", id: url.id, projectId: project.id });
    expect(codeOf(() => services.refs.remove(url.id))).toBe("not_found");
  });
});
