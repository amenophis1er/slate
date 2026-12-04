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

  it("point to artifacts by key, from any number of cards, and say what the artifact is", () => {
    const { add, services, project } = setup();
    const first = add("Build the page");
    const second = add("Write the copy");
    const home = add("Design the page");
    const design = services.artifacts.create({ projectId: project.id, itemId: home.id, title: "Page design", content: "# Design" });
    const ref = services.refs.add({ itemId: first.id, type: "artifact", target: design.key!.toLowerCase(), label: "the design" });
    // Stored by id, so a move (a new key) does not break it; shown with its key, kind and title.
    expect(ref).toMatchObject({ type: "artifact", target: design.id, label: "the design" });
    expect(ref.artifact).toEqual({ id: design.id, key: design.key, projectId: project.id, kind: "markdown", title: "Page design" });
    // A3 alone names one of the item's own project; pointing to it twice is pointing to it once.
    const bare = services.refs.add({ itemId: second.id, type: "artifact", target: `A${design.key!.split("-A")[1]}` });
    expect(bare.target).toBe(design.id);
    expect(services.refs.add({ itemId: second.id, type: "artifact", target: design.id }).id).toBe(bare.id);
    expect(services.items.get(second.id).refs).toHaveLength(1);
    // The artifact knows the cards that point to it, besides the one it is attached to (even when that one points too).
    services.refs.add({ itemId: home.id, type: "artifact", target: design.id });
    expect(services.artifacts.get(design.id).referencedBy.map((i) => [i.key, i.title])).toEqual([
      [first.key, "Build the page"],
      [second.key, "Write the copy"],
    ]);
    expect(codeOf(() => services.refs.add({ itemId: first.id, type: "artifact", target: "ZZ-A9" }))).toBe("not_found");
    expect(codeOf(() => services.refs.add({ itemId: first.id, type: "artifact", target: first.key! }))).toBe("not_found");
    // A deleted artifact leaves the ref, which says it is gone.
    services.artifacts.remove(design.id);
    expect(services.items.get(first.id).refs[0]).toMatchObject({ type: "artifact", target: design.id, artifact: null });
  });

  it("keep the order they were given in, even when added in the same moment", () => {
    const { services, project } = setup();
    const targets = Array.from({ length: 12 }, (_, i) => `https://example.com/${i}`);
    const item = services.items.create({ projectId: project.id, title: "x", refs: targets.map((target) => ({ type: "url", target })) });
    expect(services.items.get(item.id).refs.map((r) => r.target)).toEqual(targets);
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

describe("file ref line ranges", () => {
  it("normalizes #L40, #L40-80 and #L40-L80 and keeps the sandbox check on the path", () => {
    const { add, services, project } = setup();
    const item = add("x");
    const target = (t: string) => services.refs.add({ itemId: item.id, type: "file", target: t }).target;
    expect(target("src/a.ts#L40")).toBe("src/a.ts#L40");
    expect(target("./src/../src/a.ts#L40-80")).toBe("src/a.ts#L40-80");
    expect(target(`${path.join(project.path, "src", "a.ts")}#L40-L80`)).toBe("src/a.ts#L40-80");
    expect(target("src/a.ts#L7-7")).toBe("src/a.ts#L7");
    expect(target("notes#todo.md")).toBe("notes#todo.md");
    const code = (t: string) => codeOf(() => services.refs.add({ itemId: item.id, type: "file", target: t }));
    expect(code("src/a.ts#L0")).toBe("invalid_argument");
    expect(code("src/a.ts#L80-40")).toBe("invalid_argument");
    expect(code("src/a.ts#L4x")).toBe("invalid_argument");
    expect(code("src/a.ts#L4-")).toBe("invalid_argument");
    expect(code("../outside.ts#L1")).toBe("sandbox");
    expect(code("#L3")).toBe("invalid_argument");
  });

  it("read returns only the range and says which lines; full returns the whole file", () => {
    const { add, services, project } = setup();
    const item = add("x");
    const text = Array.from({ length: 10 }, (_, i) => `line ${i + 1}\n`).join("");
    write(path.join(project.path, "src", "a.ts"), text);
    const read = (t: string, full = false) => services.refs.read(services.refs.add({ itemId: item.id, type: "file", target: t }).id, { full });
    expect(read("src/a.ts#L3-5")).toMatchObject({ state: "ok", content: "line 3\nline 4\nline 5\n", size: text.length, lines: { start: 3, end: 5, total: 10 } });
    expect(read("src/a.ts#L10")).toMatchObject({ content: "line 10\n", lines: { start: 10, end: 10, total: 10 } });
    expect(read("src/a.ts#L9-40")).toMatchObject({ content: "line 9\nline 10\n", lines: { start: 9, end: 40, total: 10 } });
    expect(read("src/a.ts#L20")).toMatchObject({ content: "", lines: { start: 20, end: 20, total: 10 } });
    expect(read("src/a.ts#L3-5", true)).toMatchObject({ content: text, lines: { start: 3, end: 5, total: 10 } });
    expect(read("src/a.ts")).not.toHaveProperty("lines");
    write(path.join(project.path, "crlf.txt"), "a\r\nb\r\nc");
    expect(read("crlf.txt#L2-3")).toMatchObject({ content: "b\r\nc", lines: { start: 2, end: 3, total: 3 } });
    expect(read("gone.ts#L2")).toMatchObject({ state: "missing" });
  });

  it("read re-checks the sandbox on the path part", () => {
    const { add, services, project } = setup();
    const item = add("x");
    const id = services.refs.add({ itemId: item.id, type: "file", target: "later.ts#L1-2" }).id;
    const outside = tempDir();
    write(path.join(outside, "secret.ts"), "secret\n");
    symlinkSync(path.join(outside, "secret.ts"), path.join(project.path, "later.ts"));
    expect(codeOf(() => services.refs.read(id))).toBe("sandbox");
  });

  it("round-trips through a board file", () => {
    const { add, services, project } = setup();
    const item = add("x", { refs: [{ type: "file", target: "src/a.ts#L4-9", label: "the loop" }] });
    const text = services.export.project(project.id);
    expect(text).toContain("src/a.ts#L4-9");
    const result = services.import.project(project.id, text);
    expect(result.updated).toEqual([]);
    expect(services.items.get(item.id).refs.map((r) => r.target)).toEqual(["src/a.ts#L4-9"]);
  });
});
