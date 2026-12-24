import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { start } from "@slate/server";
import { describe, expect, it, vi } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import { addItem, branchName, currentItem, doneItem, exportProject, listItems, moveItem, showItem, formatImport, formatNext, importProject, nextItem, projectAdd, projectPath, projectPin, projectPins, scanTodos, startItem, wsAdd, wsPath, wsScan } from "../src/client.js";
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
  it("project pin, pins and unpin", async () => {
    const { port, root } = await setup();
    const app = path.join(root, "app");
    await wsAdd(port, "mine", root);
    await wsScan(port, "mine", true);
    expect(await projectPins(port)).toEqual(["no pinned projects; pin one with slate project pin <project>"]);
    expect(await projectPin(port, app, undefined, true)).toEqual([expect.stringMatching(/^app \(\w+\) is pinned, at place 1$/)]);
    expect(await projectPin(port, app, undefined, true)).toEqual([expect.stringMatching(/^app \(\w+\) is already pinned, at place 1$/)]);
    expect(await projectPin(port, "/", "lib", 1)).toEqual([expect.stringMatching(/^lib \(\w+\) is pinned, at place 1$/)]);
    await addItem(port, app, { title: "Walls", status: "in_motion", blockedBy: [] });
    expect(await projectPins(port)).toEqual([expect.stringMatching(/^ 1 {2}\w+ +lib {2}mine$/), expect.stringMatching(/^ 2 {2}\w+ +app {2}mine {2}\[1 in motion\]$/)]);
    expect(JSON.parse((await projectPins(port, true))[0]!)).toMatchObject([{ pinned: 1, name: "lib", workspace: "mine" }, { pinned: 2, name: "app", inMotion: 1, openIssues: 0 }]);
    expect(await projectPin(port, "/", "lib", false)).toEqual([expect.stringMatching(/^unpinned lib/)]);
    expect(await projectPin(port, "/", "lib", false)).toEqual([expect.stringMatching(/^lib \(\w+\) is not pinned$/)]);
    await expect(projectPin(port, tempDir(), undefined, true)).rejects.toThrow(/not inside a registered project; name one/);
  });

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

  it("export > the roadmap file tells the server, so a link then taken out by hand is removed", async () => {
    const { home, port, root } = await setup();
    const app = path.join(root, "app");
    await wsAdd(port, "mine", root);
    await wsScan(port, "mine", true);
    const api = async (method: string, at: string, body?: unknown) =>
      (await fetch(`http://127.0.0.1:${port}/api${at}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) })).json() as Promise<any>;
    const project = (await api("GET", "/projects")).find((p: { name: string }) => p.name === "app");
    const first = await api("POST", "/items", { projectId: project.id, title: "First" });
    const second = await api("POST", "/items", { projectId: project.id, title: "Second" });
    await api("PATCH", `/projects/${project.id}`, { roadmapFile: "ROADMAP.md" });
    const file = path.join(app, "ROADMAP.md");
    const state = async () => (await api("GET", `/projects/${project.id}/roadmap-file`)).state;
    await vi.waitFor(async () => expect(await state()).toBe("current"), 5000);
    // Edited, so the server leaves it alone while the link is made.
    writeFileSync(file, readFileSync(file, "utf8").replace("First <!--", "First, by hand <!--"));
    await api("POST", `/items/${first.id}/links`, { toId: second.id, kind: "blocks" });
    await new Promise((r) => setTimeout(r, 1500));

    const cli = path.resolve(import.meta.dirname, "..");
    const command = [path.resolve(cli, "../../node_modules/.bin/tsx"), "--conditions=@slate/source", path.join(cli, "src/bin.ts"), "export", "--port", String(port)];
    await new Promise<void>((resolve, reject) =>
      execFile("sh", ["-c", '"$@" > ROADMAP.md', "sh", ...command], { cwd: app, env: { ...process.env, HOME: home, SLATE_HOME: home } }, (err) => (err ? reject(err) : resolve())),
    );
    const text = readFileSync(file, "utf8");
    const edited = text.replace(`  - blocked by \`${first.id}\`\n`, "");
    expect(edited).not.toBe(text);
    writeFileSync(file, edited);
    const { result } = await importProject(port, app, edited, { dryRun: false, prune: false, force: false });
    expect(result).toMatchObject({ linksRemoved: 1, warnings: [] });
  }, 60_000);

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

describe("slate start <item> and slate current", () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();

  it("names branches from the key and title", () => {
    expect(branchName("SLT-42", "Ship the importer: café & more!")).toBe("slate/SLT-42-ship-the-importer-cafe-more");
    expect(branchName("SLT-7", "!!!")).toBe("slate/SLT-7");
    expect(branchName("SLT-1", "a".repeat(80))).toBe(`slate/SLT-1-${"a".repeat(40)}`);
  });

  it("branches off for an item, moves it to the first active column, and reads it back as current", async () => {
    const { port, root } = await setup();
    const app = path.join(root, "app");
    rmSync(path.join(app, ".git"), { recursive: true, force: true });
    git(app, "init", "-q", "-b", "main");
    writeFileSync(path.join(app, "README.md"), "x\n");
    git(app, "add", ".");
    git(app, "commit", "-q", "-m", "init");
    await wsAdd(port, "mine", root);
    await wsScan(port, "mine", true);
    const [added] = await addItem(port, app, { title: "Ship the importer", blockedBy: [] });
    const key = /^added (\S+) /.exec(added!)![1]!;
    const number = key.split("-")[1]!;

    expect((await currentItem(port, app))[0]).toBe("no current item: branch main names no item; start one with slate start <item>");
    expect(await startItem(port, app, number)).toEqual([`started ${key} on slate/${key}-ship-the-importer, moved to In motion: Ship the importer`]);
    expect(git(app, "branch", "--show-current")).toBe(`slate/${key}-ship-the-importer`);
    expect(await currentItem(port, app)).toEqual([`${key}  Ship the importer  [In motion]`]);

    git(app, "switch", "-q", "main");
    await expect(startItem(port, app, key)).rejects.toThrow(`branch slate/${key}-ship-the-importer already exists`);
    writeFileSync(path.join(app, "README.md"), "changed\n");
    const [other] = await addItem(port, app, { title: "Other", blockedBy: [] });
    await expect(startItem(port, app, /^added (\S+) /.exec(other!)![1]!)).rejects.toThrow(/uncommitted changes/);
    await expect(startItem(port, app, "999")).rejects.toThrow(/not found|no item/i);
  });
});

describe("slate ls, show, mv, done", () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();

  it("lists, shows, moves and finishes items by key, number or the branch's item", async () => {
    const { port, root } = await setup();
    const app = path.join(root, "app");
    rmSync(path.join(app, ".git"), { recursive: true, force: true });
    git(app, "init", "-q", "-b", "main");
    writeFileSync(path.join(app, "a.txt"), "a\n");
    git(app, "add", ".");
    git(app, "commit", "-q", "-m", "init");
    await wsAdd(port, "mine", root);
    await wsScan(port, "mine", true);
    const key = (line: string) => /^added (\S+) /.exec(line)![1]!;
    const first = key((await addItem(port, app, { title: "First", milestone: "v1", blockedBy: [] }))[0]!);
    const second = key((await addItem(port, app, { title: "Second", blockedBy: [first] }))[0]!);

    const ls = await listItems(port, app);
    expect(ls[0]).toBe("Backlog (2)");
    expect(ls[1]).toMatch(new RegExp(`^  ${first} +First  \\[v1\\]$`));
    expect(ls[2]).toMatch(new RegExp(`^  ${second} +Second  \\[blocked\\]$`));
    expect(ls).toContain("Done (0)");
    expect(await listItems(port, app, { milestone: "V1" })).toContain("Planned (0)");

    expect(await moveItem(port, app, second.split("-")[1]!, "In motion")).toEqual([`moved ${second} to In motion: Second`]);
    await expect(moveItem(port, app, second, "nowhere")).rejects.toThrow(/no column 'nowhere'; columns: backlog/);

    await startItem(port, app, first);
    writeFileSync(path.join(app, "a.txt"), "b\n");
    git(app, "commit", "-q", "-am", `feat: first\n\nslate: ${first}`);
    const show = await showItem(port, app);
    expect(show[0]).toBe(`${first}  First`);
    expect(show).toContain("  commits");
    expect(show.some((l) => /^    [0-9a-f]{7} feat: first \(/.test(l))).toBe(true);
    expect(show).toContain("  blocks");

    expect(await doneItem(port, app, undefined, "HEAD")).toEqual([`done ${first} with ${git(app, "rev-parse", "--short=7", "HEAD")}: First`]);
    expect((await showItem(port, app, first))[1]).toMatch(/^  Done · app/);
    await expect(doneItem(port, app, undefined, "nope-not-a-ref")).rejects.toThrow(/not a commit/);
    git(app, "switch", "-q", "main");
    await expect(showItem(port, app)).rejects.toThrow(/no item given and branch main names none/);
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
    expect(formatNext(project, { item, skippedBlocked: 2, skippedClaimed: 0 })).toEqual([
      "Do it  [planned]  i1 (skipped 2 blocked)",
      "  milestone v1 · tags api",
      "",
      "  line one",
      "  line two",
      "",
      "  ref      file docs/plan.md (plan)",
      "  blocker  b1 Done before [done]",
    ]);
    expect(formatNext(project, { item: null, skippedBlocked: 1, skippedClaimed: 0 })).toEqual([
      "nothing to pick up in app: no unblocked items in active or backlog columns (skipped 1 blocked)",
    ]);
  });

  it("project add without a path makes a project without a repository; project path gives it one", async () => {
    const { home, port, root } = await setup();
    await expect(projectAdd(port, root, "Trip", {})).rejects.toThrow(/no workspace/);
    await wsAdd(port, "mine", root);
    const other = tempDir();
    await wsAdd(port, "work", other);

    // The workspace: the one named, else the one the cwd is in; with neither and several, it asks.
    expect((await projectAdd(port, path.join(root, "app"), "Trip", {}))[0]).toMatch(/^created Trip \([A-Z]+\) in workspace mine, without a repository$/);
    expect((await projectAdd(port, root, "Hiring", { workspace: "WORK" }))[0]).toMatch(/in workspace work, without/);
    await expect(projectAdd(port, tempDir(), "Lost", {})).rejects.toThrow(/needs its workspace named: mine \(.+\), work/);
    // With a path it is an ordinary project, in the workspace holding it.
    expect(await projectAdd(port, other, "app", { path: path.join(root, "app") })).toEqual([expect.stringMatching(new RegExp(`^app \\([A-Z]+\\) is in workspace mine at ${path.join(root, "app")}$`))]);

    const projects = (await (await fetch(`http://127.0.0.1:${port}/api/projects`)).json()) as { name: string; path: string; key: string }[];
    const trip = projects.find((p) => p.name === "Trip")!;
    expect(path.dirname(trip.path)).toBe(path.join(home, "projects"));
    expect(await wsPath(port, "mine", root)).toEqual([`mine is already at ${root}`]);

    await expect(projectAdd(port, root, "trip", { workspace: "mine" })).rejects.toThrow(`already has the project 'Trip' (${trip.key})`);
    // `~` is the home folder even when no shell expanded it.
    vi.stubEnv("HOME", root);
    expect((await projectAdd(port, other, "app", { path: "~/app" }))[0]).toContain(`is in workspace mine at ${path.join(root, "app")}`);
    vi.unstubAllEnvs();
    await expect(projectPath(port, trip.key, trip.path)).rejects.toThrow(/a repository must be outside it/);
    const item = /^added (\S+) /.exec((await addItem(port, other, { title: "Book", blockedBy: [], project: trip.key }))[0]!)![1]!;
    for (const cwd of [other, tempDir(), path.join(root, "app"), trip.path]) {
      await expect(startItem(port, cwd, item)).rejects.toThrow(/Trip, which has no repository to make a branch in/);
    }

    writeFileSync(path.join(trip.path, "tickets.txt"), "x");
    expect(await projectPath(port, trip.key, path.join(root, "lib"))).toEqual([
      `Trip (${trip.key}) now has its repository: ${path.join(root, "lib")}`,
      `the folder slate kept for it has files in it, so it stays: ${trip.path}`,
    ]);
  });
});
