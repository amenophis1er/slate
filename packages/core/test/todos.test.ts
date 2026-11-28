import { symlinkSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findTodos } from "../src/index.js";
import { mkdirs, setup, tempDir, write } from "./helpers.js";

describe("findTodos", () => {
  it("finds TODO and FIXME comments in the common comment styles", () => {
    const text = [
      "const a = 1; // TODO: handle overflow",
      "# FIXME(amen) the cache never expires",
      "/* TODO wire the retry */",
      " * TODO - document the flags",
      "<!-- TODO: add screenshots -->",
      "-- FIXME: index this column",
      "// TODO",
      "const url = 'https://example.com/TODO';",
      'const s = "TODO: not a comment";',
      "// todo lower case does not count",
      "// TODOS is another word",
      "x = 1 //TODO tight",
    ].join("\n");
    expect(findTodos(text, "src/a.ts").map(({ line, kind, text: t, title, target }) => [line, kind, t, title, target])).toEqual([
      [1, "TODO", "handle overflow", "handle overflow", "src/a.ts#L1"],
      [2, "FIXME", "the cache never expires", "the cache never expires", "src/a.ts#L2"],
      [3, "TODO", "wire the retry", "wire the retry", "src/a.ts#L3"],
      [4, "TODO", "document the flags", "document the flags", "src/a.ts#L4"],
      [5, "TODO", "add screenshots", "add screenshots", "src/a.ts#L5"],
      [6, "FIXME", "index this column", "index this column", "src/a.ts#L6"],
      [7, "TODO", "", "TODO in src/a.ts", "src/a.ts#L7"],
      [12, "TODO", "tight", "tight", "src/a.ts#L12"],
    ]);
  });

  it("in markdown counts only HTML comments", () => {
    const text = "# TODO list\n\n* TODO: not a comment\n<!-- FIXME: broken link -->\n";
    expect(findTodos(text, "docs/README.md").map((t) => [t.line, t.text])).toEqual([[4, "broken link"]]);
  });

  it("caps long titles", () => {
    const [todo] = findTodos(`// TODO ${"word ".repeat(100)}`, "a.ts");
    expect(todo!.title.length).toBe(200);
    expect(todo!.title.endsWith("…")).toBe(true);
  });
});

describe("todos.scan", () => {
  it("skips git-ignored, binary, node_modules and .git files and does not follow symlinks", async () => {
    const { services, project } = setup();
    const p = project.path;
    write(path.join(p, ".gitignore"), "dist/\n*.log\n!keep.log\n");
    write(path.join(p, "src", "a.ts"), "// TODO: first\nconst x = 1;\n// FIXME: second\n");
    write(path.join(p, "src", "gen", ".gitignore"), "out/\n");
    write(path.join(p, "src", "gen", "out", "g.ts"), "// TODO: generated\n");
    write(path.join(p, "src", "gen", "kept.ts"), "// TODO: kept\n");
    write(path.join(p, "dist", "a.js"), "// TODO: built\n");
    write(path.join(p, "debug.log"), "# TODO: logged\n");
    write(path.join(p, "keep.log"), "# TODO: unignored\n");
    write(path.join(p, "node_modules", "dep", "i.js"), "// TODO: vendored\n");
    write(path.join(p, ".git", "hooks", "pre-commit"), "# TODO: hook\n");
    write(path.join(p, "image.bin"), Buffer.concat([Buffer.from("// TODO: binary\n"), Buffer.from([0, 1, 2])]));
    const outside = tempDir();
    write(path.join(outside, "o.ts"), "// TODO: outside\n");
    symlinkSync(outside, path.join(p, "linked"));
    symlinkSync(path.join(outside, "o.ts"), path.join(p, "linked.ts"));

    const result = await services.todos.scan({ projectId: project.id });
    expect(result.todos.map((t) => `${t.target} ${t.kind} ${t.text}`)).toEqual([
      "keep.log#L1 TODO unignored",
      "src/a.ts#L1 TODO first",
      "src/a.ts#L3 FIXME second",
      "src/gen/kept.ts#L1 TODO kept",
    ]);
    expect(result).toMatchObject({ created: 0, truncated: false });
    expect(result.todos.every((t) => t.item === null && !t.created)).toBe(true);
    expect(services.items.list({ projectId: project.id })).toEqual([]);
  });

  it("applies the repository's .gitignore when the project is a subdirectory", async () => {
    const { services, workspace, root } = setup();
    const repo = mkdirs(root, "mono");
    mkdirs(repo, ".git");
    write(path.join(repo, ".gitignore"), "build/\n");
    write(path.join(repo, ".git", "info", "exclude"), "*.tmp\n");
    const sub = mkdirs(repo, "packages", "web");
    write(path.join(sub, "build", "b.ts"), "// TODO: built\n");
    write(path.join(sub, "scratch.tmp"), "// TODO: excluded\n");
    write(path.join(sub, "web.ts"), "// TODO: real\n");
    const project = services.projects.create({ workspaceId: workspace.id, name: "web", path: sub });
    expect((await services.todos.scan({ projectId: project.id })).todos.map((t) => t.target)).toEqual(["web.ts#L1"]);
  });

  it("add creates backlog items with a file ref; running again creates no duplicates", async () => {
    const { services, project, events } = setup();
    const file = path.join(project.path, "src", "a.ts");
    write(file, "// TODO: first\nconst x = 1;\n// FIXME: second\n// TODO: first\n");

    const first = await services.todos.scan({ projectId: project.id, add: true });
    expect(first.created).toBe(3);
    expect(first.todos.every((t) => t.created && t.item)).toBe(true);
    const items = services.items.list({ projectId: project.id });
    expect(items.map((i) => [i.title, i.status, i.tags])).toEqual(
      expect.arrayContaining([
        ["first", "backlog", ["todo"]],
        ["second", "backlog", ["fixme"]],
      ]),
    );
    const second = services.items.get(first.todos[1]!.item!.id);
    expect(second.refs.map((r) => [r.type, r.target])).toEqual([["file", "src/a.ts#L3"]]);
    expect(second.details).toBe("From a FIXME comment at `src/a.ts#L3`.");
    expect(events.filter((e) => e.type === "item.created")).toHaveLength(3);

    const again = await services.todos.scan({ projectId: project.id, add: true });
    expect(again.created).toBe(0);
    expect(again.todos.map((t) => t.item?.id)).toEqual(first.todos.map((t) => t.item?.id));
    expect(again.todos.every((t) => !t.created)).toBe(true);

    // Lines moved: matched by title and path, still no duplicates.
    write(file, "import a from 'a';\n\n// TODO: first\nconst x = 1;\n// FIXME: second\n// TODO: first\n// TODO: third\n");
    const moved = await services.todos.scan({ projectId: project.id, add: true });
    expect(moved.created).toBe(1);
    expect(moved.todos.filter((t) => !t.created).map((t) => t.item?.id).sort()).toEqual(first.todos.map((t) => t.item!.id).sort());
    expect(services.items.list({ projectId: project.id })).toHaveLength(4);
  });

  it("counts an item that already has the comment's file ref, done ones included", async () => {
    const { services, project, add } = setup();
    write(path.join(project.path, "a.py"), "# TODO: tracked by hand\n# TODO: renamed\n");
    const byRef = add("Tracked by hand, retitled", { refs: [{ type: "file", target: "a.py#L1" }] });
    const byTitle = add("renamed", { refs: [{ type: "file", target: "a.py#L9" }], status: "done" });
    const result = await services.todos.scan({ projectId: project.id, add: true });
    expect(result.created).toBe(0);
    expect(result.todos.map((t) => t.item?.id)).toEqual([byRef.id, byTitle.id]);
    expect(result.todos[1]!.item).toMatchObject({ key: byTitle.key, status: "done" });
  });

  it("rejects an unknown project", async () => {
    const { services } = setup();
    await expect(services.todos.scan({ projectId: "nope" })).rejects.toMatchObject({ code: "not_found" });
  });
});
