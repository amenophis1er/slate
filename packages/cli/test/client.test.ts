import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { start } from "@slate/server";
import { describe, expect, it } from "vitest";
import { addItem, exportProject, formatImport, formatNext, importProject, nextItem, scanTodos, wsAdd, wsScan } from "../src/client.js";
import { cleanups, freePort, tempDir } from "./helpers.js";

async function setup() {
  const home = tempDir();
  const port = await freePort();
  const server = await start({ home, port, version: "test" });
  if (server.status !== "started") throw new Error("expected start");
  let open = true;
  const stop = async () => {
    if (open) await server.close();
    open = false;
  };
  cleanups.push(stop);
  const root = tempDir();
  for (const repo of ["app", "lib"]) mkdirSync(path.join(root, repo, ".git"), { recursive: true });
  return { home, port, root, stop };
}

describe("cli over the REST API", () => {
  it("ws add, ws scan --register, add with --blocked-by, next and export", async () => {
    const { home, port, root, stop } = await setup();
    const app = path.join(root, "app");

    expect((await wsAdd(port, "mine", root))[0]).toMatch(new RegExp(`^created workspace mine \\(.+\\) at ${root}$`));
    expect(await wsScan(port, "MINE", false)).toEqual([`  new         app  ${app}`, `  new         lib  ${path.join(root, "lib")}`, "2 new; run with --register to add them as projects"]);
    expect(await wsScan(port, "mine", true)).toEqual([`  added       app  ${app}`, `  added       lib  ${path.join(root, "lib")}`]);
    expect((await wsScan(port, "mine", true))[0]).toBe(`  registered  app  ${app}`);
    await expect(wsScan(port, "nope", false)).rejects.toThrow("no workspace named 'nope'");

    const [first] = await addItem(port, path.join(app, "src"), { title: "Foundation", blockedBy: [] });
    const firstId = /^added (\S+) to app in backlog: Foundation$/.exec(first!)![1]!;
    expect(await addItem(port, app, { title: "Walls", milestone: "v1", status: "planned", blockedBy: [firstId] })).toEqual([
      expect.stringMatching(new RegExp(`^added \\S+ to app in planned \\(v1\\), blocked by ${firstId}: Walls$`)),
    ]);
    await expect(addItem(port, app, { title: "x", status: "nope", blockedBy: [] })).rejects.toThrow(/nope/);
    await expect(addItem(port, tempDir(), { title: "x", blockedBy: [] })).rejects.toThrow(/not inside|no_context|registered/);

    expect((await nextItem(port, app))[0]).toBe(`Foundation  [backlog]  ${firstId}`);
    expect((await nextItem(port, app, "v1"))[0]).toBe("nothing to pick up in app: no unblocked items in milestone v1 in active or backlog columns (skipped 1 blocked)");
    expect((await nextItem(port, app, null))[0]).toBe(`Foundation  [backlog]  ${firstId}`);
    expect(await nextItem(port, app, "nope")).toEqual(["nothing to pick up in app: no unblocked items in milestone nope in active or backlog columns"]);

    const exported = await exportProject(port, home, app);
    const edited = exported.replace("Walls <!--", "Walls and roof <!--").replace("## To test\n", "## To test\n\n- [ ] Inspect\n");
    const flags = { dryRun: true, prune: false, force: false };
    const dry = await importProject(port, app, edited, flags);
    expect(formatImport("ROADMAP.md", dry.project, dry.result).at(-1)).toBe(
      "dry run of ROADMAP.md into app (nothing changed): 1 created, 1 updated, 0 moved, 0 reordered, 0 deleted, 0 link changes",
    );
    const { project, result } = await importProject(port, "/", edited, { ...flags, dryRun: false, project: "app" });
    expect(formatImport("ROADMAP.md", project, result)).toEqual([
      expect.stringMatching(/^ {2}created {5}\S+ {2}Inspect$/),
      expect.stringMatching(/^ {2}updated {5}\S+ {2}Walls and roof \(title\)$/),
      "imported ROADMAP.md into app: 1 created, 1 updated, 0 moved, 0 reordered, 0 deleted, 0 link changes",
    ]);
    const stale = await importProject(port, app, exported, flags);
    expect(formatImport("ROADMAP.md", stale.project, stale.result).at(-1)).toMatch(/^1 conflict skipped; export again/);

    const online = await exportProject(port, home, app);
    expect(online).toContain("# app");
    expect(online).toContain("Walls and roof");
    expect(await exportProject(port, home, "/", "lib")).toContain("# lib");

    await stop();
    const offline = await exportProject(port, home, app);
    expect(offline).toBe(online);
    expect(await exportProject(port, home, "/", "app")).toBe(online);
  });

  it("scan todos lists comments, --add tracks the new ones once", async () => {
    const { port, root } = await setup();
    const app = path.join(root, "app");
    await wsAdd(port, "mine", root);
    await wsScan(port, "mine", true);
    expect(await scanTodos(port, app, false)).toEqual(["no TODO or FIXME comments in app (0 files read)"]);

    writeFileSync(path.join(app, ".gitignore"), "dist/\n");
    mkdirSync(path.join(app, "dist"));
    writeFileSync(path.join(app, "dist", "out.js"), "// TODO: built output\n");
    mkdirSync(path.join(app, "src"));
    writeFileSync(path.join(app, "src", "server.ts"), "// TODO: graceful shutdown\nexport {};\n// FIXME race on close\n");
    expect(await scanTodos(port, path.join(app, "src"), false)).toEqual([
      "  new      src/server.ts:1  TODO   graceful shutdown",
      "  new      src/server.ts:3  FIXME  race on close",
      "2 TODO/FIXME comments in app: 0 tracked, 2 new",
      "run with --add to create backlog items for the new ones",
    ]);
    const added = await scanTodos(port, app, true);
    expect(added).toEqual([
      "  added    src/server.ts:1  TODO   graceful shutdown  (AP-1)",
      "  added    src/server.ts:3  FIXME  race on close  (AP-2)",
      "2 TODO/FIXME comments in app: 0 tracked, 2 added to the backlog",
    ]);
    expect(await scanTodos(port, app, true)).toEqual([
      "  tracked  src/server.ts:1  TODO   graceful shutdown  (AP-1, backlog)",
      "  tracked  src/server.ts:3  FIXME  race on close  (AP-2, backlog)",
      "2 TODO/FIXME comments in app: 2 tracked, 0 added to the backlog",
    ]);
  });

  it("export fails clearly without a server or a database", async () => {
    await expect(exportProject(await freePort(), tempDir(), "/")).rejects.toThrow(/no database at/);
  });
});

describe("formatNext", () => {
  const project = { name: "app" } as Parameters<typeof formatNext>[0];
  it("prints the item with refs and blockers, or why there is none", () => {
    const item = {
      id: "i1",
      title: "Do it",
      status: "planned",
      milestone: "v1",
      priority: 0,
      tags: ["api"],
      details: "line one\nline two",
      refs: [{ type: "file", target: "docs/plan.md", label: "plan" }],
      links: { blockedBy: [{ id: "b1", title: "Done before", status: "done", done: true }], blocks: [], relates: [] },
    } as unknown as NonNullable<Parameters<typeof formatNext>[1]["item"]>;
    expect(formatNext(project, { item, skippedBlocked: 2 })).toEqual([
      "Do it  [planned]  i1 (skipped 2 blocked)",
      "  milestone v1 · tags api",
      "",
      "  line one",
      "  line two",
      "",
      "  ref      file docs/plan.md (plan)",
      "  blocker  b1 Done before [done]",
    ]);
    expect(formatNext(project, { item: null, skippedBlocked: 1 })).toEqual([
      "nothing to pick up in app: no unblocked items in active or backlog columns (skipped 1 blocked)",
    ]);
  });
});
