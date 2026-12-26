import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { start } from "@slate/server";
import { describe, expect, it } from "vitest";
import { UsageError, parseCommand } from "../src/args.js";
import { createArtifact, listRevisions, moveArtifact, removeArtifact, restoreRevision, showArtifact, showFocus, updateArtifact } from "../src/artifact.js";
import { addItem, listItems, moveItem, showItem, wsAdd, wsScan } from "../src/client.js";
import { api } from "../src/http.js";
import { addRef, searchItems } from "../src/items.js";
import {
  addItems, archiveProject, exportWorkspace, listMoves, listProjects, listWorkspaces, removeItem, removeProject, removeWorkspace, renameWorkspace, setColumns, setProject, showColumns, showProject, showRef, touched,
} from "../src/manage.js";
import { cleanups, freePort, tempDir } from "./helpers.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
const YES = { yes: true, ask: null };

/** A server with a workspace `mine` holding two projects, app (APP) and lib (LIB). */
async function setup() {
  const home = tempDir();
  const port = await freePort();
  const server = await start({ home, port, version: "test" });
  if (server.status !== "started") throw new Error("expected start");
  cleanups.push(() => server.close());
  const root = tempDir();
  for (const repo of ["app", "lib"]) {
    mkdirSync(path.join(root, repo));
    git(path.join(root, repo), "init", "-q", "-b", "main");
    writeFileSync(path.join(root, repo, "a.ts"), "one\ntwo\nthree\n");
  }
  await wsAdd(port, "mine", root);
  await wsScan(port, "mine", true);
  const app = path.join(root, "app");
  const keys = Object.fromEntries((await api<{ name: string; key: string }[]>(port, "GET", "/projects")).map((p) => [p.name, p.key]));
  const add = async (title: string, more: Partial<Parameters<typeof addItem>[2]> = {}) => /^added (\S+) /.exec((await addItem(port, app, { title, blockedBy: [], ...more }))[0]!)![1]!;
  return { home, port, root, app, APP: keys.app!, LIB: keys.lib!, add };
}

describe("workspaces and projects in a terminal", () => {
  it("lists, renames, exports and deletes a workspace", async () => {
    const { port, root, add } = await setup();
    await add("In the export");
    expect(await listWorkspaces(port)).toEqual([`mine  ${root}  [2 projects]`]);
    expect(await renameWorkspace(port, "mine", "ours")).toEqual(["renamed mine to ours"]);
    expect(JSON.parse((await listWorkspaces(port, true))[0]!)).toEqual([expect.objectContaining({ name: "ours", rootPath: root, projects: 2 })]);
    expect(await exportWorkspace(port, "ours")).toContain("In the export");
    await archiveProject(port, root, "lib", true);
    const asked: string[] = [];
    await expect(removeWorkspace(port, "ours", { yes: false, ask: async (q) => (asked.push(q), false) })).rejects.toThrow("nothing was deleted");
    expect(asked).toEqual([expect.stringMatching(/^Delete workspace ours with its 2 projects \(1 archived\), their 1 item, artifacts and issues .* for good\? \[y\/N\] $/)]);
    expect(await listWorkspaces(port)).toHaveLength(1);
    expect(await removeWorkspace(port, "ours", { yes: false, ask: async () => true })).toEqual(["deleted workspace ours"]);
    expect(await listWorkspaces(port)).toEqual([expect.stringContaining("no workspaces")]);
    expect(existsSync(path.join(root, "app", "a.ts"))).toBe(true);
  });

  it("changes only the settings given, and moves the items of a milestone taken out", async () => {
    const { port, app, APP, add } = await setup();
    const item = await add("Ship it", { milestone: "Alpha, first" });
    await setProject(port, app, undefined, { milestones: ["Alpha, first", "Beta"], description: "The app", gitTransitions: true });
    expect((await showProject(port, app)).join("\n")).toMatch(/description +The app\n +milestones +Alpha, first, Beta\n[\s\S]*git moves +on\n +cdns +off\n[\s\S]*columns, the workspace's/);
    await expect(setProject(port, app, APP, { milestones: ["Beta"] })).rejects.toThrow(/still used by items: Alpha, first \(1\)/);
    expect(await setProject(port, app, APP, { milestones: ["Beta"], remap: { "Alpha, first": "Beta" }, description: "" })).toEqual([`changed app (${APP}): milestones, description`]);
    expect((await showItem(port, app, item)).join("\n")).toContain("milestone Beta");
    const shown = JSON.parse((await showProject(port, app, APP, true))[0]!);
    expect(shown).toMatchObject({ key: APP, milestones: ["Beta"], gitTransitions: true });
    expect(shown).not.toHaveProperty("description");
  });

  it("archives a project and deletes one, which has to be named", async () => {
    const { port, root, app, APP, LIB, add } = await setup();
    await add("One");
    expect(await archiveProject(port, app, LIB, true)).toEqual([`archived lib (${LIB}); slate project unarchive ${LIB} brings it back`]);
    expect((await listProjects(port)).join("\n")).not.toContain("lib");
    expect((await listProjects(port, { archived: true, workspace: "mine" })).join("\n")).toMatch(/lib .*\[archived\]/);
    expect(await archiveProject(port, app, LIB, false)).toEqual([`lib (${LIB}) is back`]);
    await expect(removeProject(port, app, APP, { yes: false, ask: null })).rejects.toThrow(/nothing was deleted: this deletes app .* with its 1 item,.* run it again with --yes/);
    expect(await removeProject(port, app, APP, YES)).toEqual([`deleted app (${APP})`]);
    expect(JSON.parse((await listProjects(port, { json: true }))[0]!)).toEqual([expect.objectContaining({ key: LIB, path: path.join(root, "lib") })]);
    for (const argv of [["project", "rm"], ["ws", "rm"], ["rm"], ["artifact", "rm"]]) expect(() => parseCommand(argv)).toThrow(UsageError);
  });

  it("columns --json is what columns set takes back; reset takes the workspace's again", async () => {
    const { port, app, add } = await setup();
    const item = await add("Look at it", { status: "to_test" });
    const list = JSON.parse((await showColumns(port, app, {}, true))[0]!) as { key: string; label: string }[];
    expect(list.map((c) => c.key)).toEqual(["backlog", "planned", "in_motion", "to_test", "done"]);
    const fewer = JSON.stringify(list.filter((c) => c.key !== "to_test").map((c) => (c.key === "in_motion" ? { ...c, label: "Doing" } : c)));
    await expect(setColumns(port, app, {}, fewer, {})).rejects.toThrow(/still used by items: to_test \(1\)/);
    expect((await setColumns(port, app, {}, fewer, { to_test: "in_motion" })).join("\n")).toContain("Doing");
    expect((await showItem(port, app, item))[1]).toContain("Doing");
    expect((await showColumns(port, app, { workspace: "mine" })).join("\n")).toContain("In motion");
    expect((await setColumns(port, app, {}, null, {}))[0]).toContain("has its workspace's columns again");
    await expect(setColumns(port, app, {}, "[]", {})).rejects.toThrow(/slate columns reset/);
    await expect(setColumns(port, app, {}, JSON.stringify([{ ...list[0], is_default: true }]), {})).rejects.toThrow(/no field is called 'is_default'/);
  });
});

describe("items in a terminal, the rest", () => {
  it("adds many at once or none, places them, finds them by workspace, and deletes one", async () => {
    const { port, app, APP, add } = await setup();
    const first = await add("First");
    const made = await addItems(port, app, JSON.stringify([{ title: "Second", tags: ["x"], blockedBy: ["1"] }, { title: "Third", refs: [{ type: "url", target: "https://example.com" }] }]));
    expect(made).toEqual(["added 2 items to app", expect.stringContaining(`${APP}-2`), expect.stringContaining(`${APP}-3`)]);
    expect((await showItem(port, app, "2")).join("\n")).toContain(`${first} First`);
    await expect(addItems(port, app, JSON.stringify([{ title: "Fourth" }, { title: "" }]))).rejects.toThrow();
    await expect(addItems(port, app, JSON.stringify([{ title: "Fourth", blocked_by: ["1"] }]))).rejects.toThrow(/no field is called 'blocked_by'/);
    await expect(addItems(port, app, "{}")).rejects.toThrow(/not a JSON list of objects/);

    await add("Before second", { before: "2" });
    await moveItem(port, app, "3", "backlog", { top: true });
    await moveItem(port, app, "1", "backlog", { after: "2" });
    const order = (await listItems(port, app, { status: "backlog" })).slice(1).map((l) => l.trim().split(/\s+/)[0]);
    expect(order).toEqual([3, 4, 2, 1].map((n) => `${APP}-${n}`));

    await addItems(port, app, JSON.stringify([{ title: "On top", position: "top" }, { title: "Under it", after: "3" }]));
    expect((await listItems(port, app, { status: "backlog" })).slice(1, 4).map((l) => l.trim().split(/\s{2,}|(?<=-\d) +/).at(-1))).toEqual(["On top", "Third", "Under it"]);
    const found = (await searchItems(port, tempDir(), { query: "second", all: false, allProjects: false, workspace: "MINE" })).join("\n");
    expect(found).toContain("Before second");
    await expect(removeItem(port, app, "3", { yes: false, ask: null })).rejects.toThrow(/--yes/);
    expect(await removeItem(port, app, "3", YES)).toEqual([`deleted ${APP}-3: Third`]);
    await expect(showItem(port, app, "3")).rejects.toThrow(/not found/);
  });

  it("shows an attached file, or its lines, and says when an item moved", async () => {
    const { port, app, APP, add } = await setup();
    await add("Read it");
    await addRef(port, app, { item: "1", target: "a.ts#L2" });
    await addRef(port, app, { item: "1", target: "https://example.com/x" });
    expect(await showRef(port, app, { item: "1", ref: "a.ts#L2", full: false })).toBe("two\n");
    expect(await showRef(port, app, { item: "1", ref: "a.ts#L2", full: true })).toBe("one\ntwo\nthree\n");
    await expect(showRef(port, app, { item: "1", ref: "https://example.com/x", full: false })).rejects.toThrow(/is a url; only a file/);

    await moveItem(port, app, "1", "in_motion");
    expect((await listMoves(port, app, { item: "1" })).map((l) => l.replace(/\d{4}-\d\d-\d\d \d\d:\d\d/, "TIME"))).toEqual([`${APP}-1  Read it`, "  TIME  made in Backlog", "  TIME  Backlog → In motion"]);
    expect(await listMoves(port, app, {})).toHaveLength(2);
    expect(await listMoves(port, app, { until: "2020-01-01" })).toEqual(["no moves in app in that time"]);
    // A date is a day here, as the times printed are: today's moves are since today and not until it.
    const now = new Date();
    const day = (more: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + more, 12).toLocaleDateString("sv");
    expect(await listMoves(port, app, { since: day(0), until: day(1) })).toHaveLength(2);
    expect(await listMoves(port, app, { since: day(1) })).toEqual(["no moves in app in that time"]);
    expect(await listMoves(port, app, { until: day(0) })).toEqual(["no moves in app in that time"]);
    await expect(listMoves(port, app, { since: "2026-02-30" })).rejects.toThrow(/a date \(/);
    await expect(listMoves(port, app, { since: "yesterday" })).rejects.toThrow(/a date \(2026-12-23\)/);
    expect((await touched(port, app, { item: "1" }))[0]).toContain("no architecture model yet");
    expect((await touched(port, app, { milestone: null }))[0]).toContain("app, 0 items without a milestone with commits");
  });
});

describe("artifacts in a terminal, the rest", () => {
  it("goes back to a revision, moves to another project and to the personal space, and is deleted", async () => {
    const { port, app, APP, LIB } = await setup();
    const file = path.join(app, "plan.md");
    writeFileSync(file, "# One\n");
    await createArtifact(port, app, "user", { title: "Plan", file, personal: false });
    writeFileSync(file, "# Two\n");
    await updateArtifact(port, app, "agent", { artifact: "A1", file, note: "second thoughts" });
    expect((await listRevisions(port, app, { artifact: "A1" })).join("\n")).toMatch(/2 .*an agent .*second thoughts\n +1 .*you/);
    expect((await restoreRevision(port, app, "user", { artifact: "A1", revision: 1 }))[0]).toBe(`${APP}-A1 is as it was at revision 1, now revision 3: Plan`);
    expect(await showArtifact(port, app, { artifact: "A1" })).toBe("# One\n");
    await expect(restoreRevision(port, app, "user", { artifact: "A1", revision: 9 })).rejects.toThrow();

    expect((await moveArtifact(port, app, { artifact: "A1", project: LIB, personal: false }))[0]).toBe(`${APP}-A1 is now ${LIB}-A1 in lib: Plan`);
    expect((await moveArtifact(port, app, { artifact: `${APP}-A1`, project: "lib", personal: false }))[0]).toContain("is in lib already");
    expect((await moveArtifact(port, app, { artifact: `${LIB}-A1`, personal: true }))[0]).toMatch(/is now ME-A1/);
    await expect(removeArtifact(port, app, "ME-A1", { yes: false, ask: null })).rejects.toThrow(/"Plan" with its revisions/);
    expect(await removeArtifact(port, app, "ME-A1", YES)).toEqual(["deleted ME-A1: Plan"]);
    expect(await showFocus(port)).toEqual(["no design frame is open in slate"]);
  });
});

describe("what is typed", () => {
  it("project set reads the whole list of milestones, on and off, and what clears", () => {
    expect(parseCommand(["project", "set", "APP", "--milestone", "A, B", "--milestone", "C", "--remap", "X=none", "--remap", "Y=C", "--roadmap-file", "none", "--cdns", "on", "--arch-auto", "off", "--description", ""])).toEqual({
      name: "project-set",
      project: "APP",
      settings: { milestones: ["A, B", "C"], remap: { X: null, Y: "C" }, roadmapFile: null, artifactCdns: true, archAuto: false, description: "" },
    });
    expect(parseCommand(["project", "set", "--milestone", "none"])).toEqual({ name: "project-set", settings: { milestones: [] } });
    for (const argv of [[], ["--cdns", "yes"], ["--remap", "X=Y"], ["--milestone", "none", "--milestone", "A"], ["--milestone", "A", "--remap", "X"], ["--name", " "]]) {
      expect(() => parseCommand(["project", "set", ...argv]), argv.join(" ")).toThrow(UsageError);
    }
  });

  it("takes one place, one scope and one form at a time", () => {
    expect(parseCommand(["mv", "1", "done", "--after", "2"])).toEqual({ name: "mv", item: "1", column: "done", after: "2" });
    expect(parseCommand(["add", "--from", "-", "--project", "APP"])).toEqual({ name: "add-many", file: "-", project: "APP" });
    expect(parseCommand(["artifact", "export", "A1", "--kit", "--chosen"])).toMatchObject({ kit: true, pdf: false, chosen: true });
    expect(parseCommand(["add", "x", "--details=--from"])).toMatchObject({ name: "add", details: "--from" });
    expect(parseCommand(["add", "--", "--from"])).toMatchObject({ name: "add", title: "--from" });
    expect(parseCommand(["scan", "todos", "--project", "APP"])).toEqual({ name: "scan-todos", add: false, project: "APP" });
    for (const argv of [
      ["add"], ["add", "--from", "f", "--status", "done"], ["columns", "reset", "--remap", "a=b=c"],
      ["mv", "1", "done", "--top", "--after", "2"], ["add", "x", "--top", "--before", "2"], ["add", "x", "--from", "f"], ["search", "x", "--workspace", "w", "--project", "p"],
      ["columns", "--workspace", "w", "--project", "p"], ["columns", "set"], ["moves", "1", "--since", "2026-01-01"], ["touched", "1", "--milestone", "m"],
      ["artifact", "mv", "A1"], ["artifact", "mv", "A1", "LIB", "--personal"], ["artifact", "restore", "A1", "last"], ["artifact", "export", "A1", "--kit", "--pdf"], ["artifact", "export", "A1", "--chosen"],
    ]) expect(() => parseCommand(argv), argv.join(" ")).toThrow(UsageError);
  });

  it("the built program deletes nothing without --yes when nobody can answer", async () => {
    const { home, port, app, add } = await setup();
    const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const env = { ...process.env, SLATE_HOME: home, SLATE_PORT: String(port), SLATE_NO_START: "1" };
    const slate = (...args: string[]) =>
      new Promise<{ code: number; out: string; err: string }>((resolve) => {
        execFile(path.resolve(cli, "../../node_modules/.bin/tsx"), ["--conditions=@slate/source", path.join(cli, "src/bin.ts"), ...args], { cwd: app, env, encoding: "utf8" }, (err, out, stderr) => resolve({ code: err ? Number(err.code) : 0, out, err: stderr }));
      });
    const item = await add("Keep me");
    const refused = await slate("rm", item);
    expect([refused.code, refused.err]).toEqual([1, expect.stringMatching(/^slate: nothing was deleted: .*--yes\n$/)]);
    expect((await slate("rm", item, "--yes")).out).toBe(`deleted ${item}: Keep me\n`);
  });
});
