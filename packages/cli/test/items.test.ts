import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { artifactKindSchema, refTypeSchema } from "@slate/core";
import { start } from "@slate/server";
import { describe, expect, it } from "vitest";
import { KINDS, REF_TYPES, parseCommand, UsageError } from "../src/args.js";
import { artifactGuide, createArtifact, exportArtifactFile, listArtifacts, showArtifact, updateArtifact } from "../src/artifact.js";
import { addItem, currentItem, doneItem, exportProject, importProject, itemFor, listItems, moveItem, nextItem, projectAdd, projectNamed, showItem, startItem, wsAdd, wsScan } from "../src/client.js";
import { api } from "../src/http.js";
import { addRef, claimItem, editItem, linkItems, overview, refTypeOf, releaseItem, removeRef, searchItems, tickItem } from "../src/items.js";
import { decideIssue, decideIssues, fileIssue, listIssues, showIssue } from "../src/issues.js";
import { fileReview, findingsOf, listReviews, removeReview, settleFindings, showReview, startReview } from "../src/review.js";
import { listQuestions, postMessage, removeMessage, resolveQuestion, showThread } from "../src/thread.js";
import { NOTHING_ARRIVED, allowWakes, waitFor } from "../src/wait.js";
import { cleanups, freePort, tempDir } from "./helpers.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();

/** A server with two git projects, `app` and `lib`, and a way to add an item and get its key. */
async function setup() {
  const home = tempDir();
  const port = await freePort();
  const server = await start({ home, port, version: "test" });
  if (server.status !== "started") throw new Error("expected start");
  cleanups.push(() => server.close());
  const root = tempDir();
  for (const repo of ["app", "lib"]) {
    mkdirSync(path.join(root, repo, "src"), { recursive: true });
    git(path.join(root, repo), "init", "-q", "-b", "main");
    writeFileSync(path.join(root, repo, "src", "a.ts"), "one\ntwo\n");
    git(path.join(root, repo), "add", ".");
    git(path.join(root, repo), "commit", "-qm", "first");
  }
  await wsAdd(port, "mine", root);
  await wsScan(port, "mine", true);
  const [app, lib] = [path.join(root, "app"), path.join(root, "lib")];
  const add = async (cwd: string, title: string, more: Partial<Parameters<typeof addItem>[2]> = {}) =>
    /^added (\S+) /.exec((await addItem(port, cwd, { title, blockedBy: [], ...more }))[0]!)![1]!;
  const json = async (lines: Promise<string[]>) => {
    const out = await lines;
    expect(out).toHaveLength(1);
    return JSON.parse(out[0]!);
  };
  return { home, port, root, app, lib, add, json };
}

describe("the daily loop in a terminal", () => {
  it("works on a project without a repository from anywhere: --project names it, an item's key is enough", async () => {
    const { home, port, app, add, json } = await setup();
    const away = tempDir();
    const project = /^created Trip to Rome \(([A-Z]+)\)/.exec((await projectAdd(port, app, "Trip to Rome", { workspace: "mine" }))[0]!)![1]!;
    expect((await json(listItems(port, away, { project, json: true }))).project).toEqual({ key: project, name: "Trip to Rome" });
    const inApp = await add(app, "App first");
    const first = await add(away, "Book the train", { project: project.toLowerCase() });
    // The number is the named project's, also from inside another one that has that number too.
    expect(await addItem(port, app, { title: "Pack the train bag", blockedBy: ["1"], project: "trip to rome" })).toEqual([expect.stringContaining(`blocked by ${first}: Pack`)]);
    const second = `${project}-2`;
    expect([first, inApp.endsWith("-1")]).toEqual([`${project}-1`, true]);

    const byId = (await itemFor(port, away, first)).project.id;
    for (const named of [project, "Trip to Rome", byId]) {
      expect((await listItems(port, app, { project: named })).join("\n")).toContain("Book the train");
      expect((await json(nextItem(port, app, undefined, true, named))).item.key).toBe(first);
      expect((await json(searchItems(port, app, { query: "train", all: false, allProjects: false, project: named, json: true }))).items).toHaveLength(2);
      expect(await exportProject(port, home, away, named)).toContain("# Trip to Rome");
    }
    const board = await exportProject(port, home, away, project);
    expect((await importProject(port, away, board, { project, dryRun: true, prune: false, force: false })).project.id).toBe(byId);

    writeFileSync(path.join(away, "plan.md"), "# Plan\n");
    const make = (cwd: string, more: { item?: string; project?: string }) => createArtifact(port, cwd, "user", { title: "Plan", file: path.join(away, "plan.md"), personal: false, ...more });
    expect((await make(app, { project, item: "2" }))[0]).toBe(`created ${project}-A1 (markdown) in Trip to Rome on ${second}: Plan`);
    expect((await make(away, { project }))[0]).toBe(`created ${project}-A2 (markdown) in Trip to Rome: Plan`);
    expect(await listArtifacts(port, away, { project, personal: false })).toHaveLength(2);
    expect(await listArtifacts(port, app, { project, item: "2", personal: false })).toHaveLength(1);
    await expect(make(app, { project, item: inApp })).rejects.toThrow(`${inApp} is in app, not in Trip to Rome`);

    // The commands on one item need no project named.
    expect((await showItem(port, away, first))[1]).toContain("Trip to Rome");
    expect((await editItem(port, away, { item: first, details: "Window seat." }))[0]).toContain(`edited ${first}`);
    expect((await claimItem(port, away, { item: first, by: "me", force: false }))[0]).toContain(`claimed ${first} for me`);
    expect((await releaseItem(port, away, { item: first, by: "me", force: false }))[0]).toContain(`released ${first}`);
    await linkItems(port, away, { from: first, kind: "relates", to: inApp, remove: false });
    expect((await addRef(port, away, { item: first, target: "https://example.com/train" }))[0]).toContain("attached url");
    expect((await addRef(port, away, { item: first, target: `${project}-A2` }))[0]).toContain("attached artifact");
    expect((await removeRef(port, away, { item: first, ref: "https://example.com/train" }))[0]).toContain("removed url");
    await expect(addRef(port, away, { item: first, target: "plan.md" })).rejects.toThrow();
    expect(await json(showItem(port, away, first, true))).toMatchObject({ details: "Window seat.", refs: [{ type: "artifact" }], blocks: [{ key: second }], relates: [{ key: inApp }] });
    await moveItem(port, away, first, "in_motion");
    expect((await doneItem(port, away, first))[0]).toBe(`done ${first}: Book the train`);
    expect((await json(nextItem(port, away, undefined, true, project))).item.key).toBe(second);
  });

  it("says to name a project where there is none, and refuses a name that is none's or two's", async () => {
    const { port } = await setup();
    const away = tempDir();
    await expect(addItem(port, away, { title: "x", blockedBy: [] })).rejects.toThrow(/not inside a registered project; name one with --project <key>/);
    await expect(listItems(port, away)).rejects.toThrow(/--project/);
    await expect(nextItem(port, away)).rejects.toThrow(/--project/);
    await expect(listArtifacts(port, away, { personal: false })).rejects.toThrow(/--personal .*--project/);
    await expect(listItems(port, away, { project: "nope" })).rejects.toThrow(/no project named 'nope'/);
    const list = [{ id: "1", key: "LIB", name: "Books" }, { id: "2", key: "BK", name: "lib" }];
    expect(projectNamed(list, "LIB").id).toBe("1");
    expect(projectNamed(list, "lib").id).toBe("2");
    expect(() => projectNamed(list, "Lib")).toThrow(/2 projects go by 'Lib'; use the id/);
  });

  it("search keeps to the project, and widens when asked or given an item's key", async () => {
    const { port, root, app, lib, add, json } = await setup();
    const here = await add(app, "Token refresh", { details: "Rotate it before it expires.", tags: ["auth"], priority: 3 });
    const there = await add(lib, "Token cache");
    await add(app, "Read utf-8 files");
    await add(lib, "Write utf-8 files");
    const base = { all: false, allProjects: false };
    expect(await searchItems(port, app, { ...base, query: "token" })).toEqual([`${here.padEnd(9)} Token refresh  [backlog · high]`]);
    expect(await searchItems(port, path.join(app, "src"), { ...base, query: "expires" })).toEqual([expect.stringContaining(here), "          Rotate it before it expires."]);
    const all = await json(searchItems(port, app, { ...base, query: "token", allProjects: true, json: true }));
    expect(all).toMatchObject({ more: false });
    expect(all.items.map((i: { key: string }) => i.key).sort()).toEqual([here, there].sort());
    expect(all.items.find((i: { key: string }) => i.key === here)).toEqual({ key: here, title: "Token refresh", status: "backlog", priority: 3, tags: ["auth"] });
    // Outside every project it looks everywhere.
    expect((await json(searchItems(port, tempDir(), { ...base, query: "token", json: true }))).items).toHaveLength(2);
    // Shaped like a key, but no item's.
    expect((await json(searchItems(port, app, { ...base, query: "utf-8", json: true }))).items).toHaveLength(1);
    await editItem(port, app, { item: here, details: `After ${there}.` });
    expect(await searchItems(port, lib, { ...base, query: there.toLowerCase() })).toEqual([expect.stringContaining(here), `          After ${there}.`, expect.stringContaining(there)]);

    expect(await searchItems(port, app, { ...base, query: "e", limit: 1 })).toEqual(expect.arrayContaining(["the first 1 in app; --limit <n> shows more"]));
    await moveItem(port, app, here, "done");
    expect(await searchItems(port, app, { ...base, query: "token" })).toEqual(["no items match 'token' in app (done items left out; --all includes them)"]);
    expect(await searchItems(port, app, { ...base, query: "token", all: true })).toHaveLength(1);
    // A column by its label, as in slate ls.
    const label = (JSON.parse((await listItems(port, app, { json: true }))[0]!) as { columns: { kind: string; label: string }[] }).columns.find((c) => c.kind === "done")!.label;
    expect(await searchItems(port, app, { ...base, query: "token", status: label })).toHaveLength(1);
    await expect(searchItems(port, app, { ...base, query: "token", status: label.toUpperCase(), allProjects: true })).rejects.toThrow(/takes a column's key/);
    // The done column by name lists its items, in both forms.
    expect(await listItems(port, app, { status: "done" })).toEqual([`${label} (1)`, expect.stringContaining(here)]);
    expect((await json(listItems(port, app, { status: "done", json: true }))).columns).toMatchObject([{ count: 1, items: [{ key: here }] }]);
    await expect(searchItems(port, app, { ...base, query: "token", status: "nope" })).rejects.toThrow(/no column 'nope'/);
    expect(await searchItems(port, root, { ...base, query: "token" })).toHaveLength(1);
  });

  it("edits only what is given, and refuses an edit made from an older revision", async () => {
    const { port, app, lib, add, json } = await setup();
    const key = await add(app, "Walls", { details: "Brick.", milestone: "v1", tags: ["a"], priority: 1 });
    const show = () => json(showItem(port, app, key, true));
    expect(await show()).toMatchObject({ key, title: "Walls", details: "Brick.", milestone: "v1", tags: ["a"], priority: 1, revision: 1 });
    expect(await editItem(port, app, { item: key.split("-")[1]!, title: "Walls and roof", tags: ["b", "c"] })).toEqual([`edited ${key} (title, tags), revision 2: Walls and roof`]);
    expect(await show()).toMatchObject({ title: "Walls and roof", details: "Brick.", milestone: "v1", tags: ["b", "c"], priority: 1 });
    await expect(editItem(port, app, { item: key, title: "x", expect: 1 })).rejects.toThrow(/revision|changed/i);
    await editItem(port, app, { item: key, details: "", milestone: null, tags: [], priority: 0, expect: 2 });
    const cleared = await show();
    for (const field of ["details", "milestone", "tags", "priority"]) expect(cleared).not.toHaveProperty(field);
    // A key works from another project, and from no project at all.
    await editItem(port, lib, { item: key, title: "From lib" });
    await editItem(port, tempDir(), { item: key, title: "From nowhere" });
    expect((await show()).title).toBe("From nowhere");
    await expect(editItem(port, tempDir(), { title: "x" })).rejects.toThrow(/inside|no item given|context/);
  });

  it("lists the points of a checklist, and ticks one of them", async () => {
    const { port, app, add, json } = await setup();
    const key = await add(app, "Roof", { details: "Before the rain.\n\n- [ ] Beams\n\n## Outside\n\n- [x] Tiles\n- [ ] Gutter" });
    expect(await tickItem(port, app, { item: key, done: true })).toEqual([`${key}  1/3  Roof`, "  [ ] Beams", "  Outside", "  [x] Tiles", "  [ ] Gutter"]);
    expect(await tickItem(port, app, { item: key, point: "gutter", under: "outside", done: true })).toEqual([`ticked “gutter” in ${key}, 2/3: Roof`]);
    expect(await tickItem(port, app, { item: key, point: "Tiles", done: false })).toEqual([`unticked “Tiles” in ${key}, 1/3: Roof`]);
    expect((await json(showItem(port, app, key, true))).details).toBe("Before the rain.\n\n- [ ] Beams\n\n## Outside\n\n- [ ] Tiles\n- [x] Gutter");
    await expect(tickItem(port, app, { item: key, point: "Chimney", done: true })).rejects.toThrow(/no point says “Chimney”.*“Beams”/);
    // By its id too, which one word of ten letters is not.
    const { id } = await api<{ id: string }>(port, "GET", `/items/${key}`);
    expect((await tickItem(port, app, { point: id, done: true }))[0]).toBe(`${key}  1/3  Roof`);
    await expect(tickItem(port, app, { point: id, done: false })).rejects.toThrow(/which point/);
    await expect(tickItem(port, app, { point: "Migrations", done: true })).rejects.toThrow(/no item given/);
    expect((await listItems(port, app)).join("\n")).toMatch(/Roof {2}\[1\/3/);
    expect((await json(listItems(port, app, { json: true }))).columns.flatMap((c: { items?: { key: string; checklist?: unknown }[] }) => c.items ?? []).find((i: { key: string }) => i.key === key).checklist).toEqual({ done: 1, total: 3 });
    expect((await showItem(port, app, key)).join("\n")).toContain("checklist 1/3");
    expect((await json(showItem(port, app, key, true))).checklist).toEqual({ done: 1, total: 3 });
    expect(await moveItem(port, app, key, "done")).toEqual([`moved ${key} to Done: Roof`, "  2 of its 3 checklist points are not ticked"]);
    await moveItem(port, app, key, "planned");
    expect(await doneItem(port, app, key)).toEqual([`done ${key}: Roof`, "  2 of its 3 checklist points are not ticked"]);
    const plain = await add(app, "Plain");
    expect(await tickItem(port, app, { item: plain, done: true })).toEqual([`${plain} has no checklist: Plain`]);
    expect(parseCommand(["tick", "SLT-4"])).toEqual({ name: "tick", item: "SLT-4", done: true });
    expect(parseCommand(["tick", "All tests pass", "--under", "Api"])).toEqual({ name: "tick", point: "All tests pass", under: "Api", done: true });
    expect(parseCommand(["untick", "4", "Tests"])).toEqual({ name: "tick", item: "4", point: "Tests", done: false });
    expect(() => parseCommand(["untick", "4"])).toThrow(/which point/);
  });

  it("claims for this worktree, which next then gives back here and skips elsewhere", async () => {
    const { port, root, app, add, json } = await setup();
    const key = await add(app, "First");
    const second = await add(app, "Second");
    const other = path.join(root, "app-two");
    git(app, "worktree", "add", "-q", "-b", "two", other);
    expect((await claimItem(port, path.join(app, "src"), { item: key, force: false }))[0]).toMatch(new RegExp(`^claimed ${key} for ${realpathSync(app)} until .+: First$`));
    expect((await json(nextItem(port, app, undefined, true))).item.key).toBe(key);
    expect(await json(nextItem(port, other, undefined, true))).toMatchObject({ item: { key: second }, skippedClaimed: 1 });
    expect((await showItem(port, app, key))[1]).toContain(`claimed by ${realpathSync(app)}`);
    await expect(claimItem(port, other, { item: key, force: false })).rejects.toThrow(/is claimed by .+; --force takes it over/);
    await expect(releaseItem(port, other, { item: key, force: false })).rejects.toThrow(/belongs to .+; --force drops it/);
    await claimItem(port, other, { item: key, minutes: 5, force: true });
    expect(await releaseItem(port, other, { item: key, force: false })).toEqual([`released ${key}: First`]);
    expect(await releaseItem(port, other, { item: key, force: false })).toEqual([`${key} is not claimed: First`]);
    await claimItem(port, app, { item: key, by: "session-9", force: false });
    expect((await showItem(port, app, key))[1]).toContain("claimed by session-9");
  });

  it("links both ways round, and unlinks", async () => {
    const { port, app, add, json } = await setup();
    const [a, b] = [await add(app, "A"), await add(app, "B")];
    expect(await linkItems(port, app, { from: a, kind: "blocks", to: b.split("-")[1]!, remove: false })).toEqual([`linked: ${a} blocks ${b}`]);
    expect((await json(showItem(port, app, b, true))).blockedBy).toEqual([{ key: a, title: "A", status: "backlog", done: false }]);
    await expect(linkItems(port, app, { from: b, kind: "blocks", to: a, remove: false })).rejects.toThrow(`${b} blocks ${a} would make a cycle: ${a} already blocks ${b}`);
    expect(await linkItems(port, app, { from: b, kind: "blocked-by", to: a, remove: true })).toEqual([`unlinked: ${a} blocks ${b}`]);
    await expect(linkItems(port, app, { from: b, kind: "blocked-by", to: a, remove: true })).rejects.toThrow(`no such link: ${a} blocks ${b}`);
    await linkItems(port, app, { from: b, kind: "relates", to: a, remove: false });
    expect(await linkItems(port, app, { from: a, kind: "relates", to: b, remove: true })).toEqual([`unlinked: ${a} relates to ${b}`]);
    // --blocked-by takes a number, as every item argument does.
    const c = await add(app, "C", { blockedBy: [a.split("-")[1]!] });
    expect((await json(showItem(port, app, c, true))).blocked).toBe(true);
  });

  it("attaches refs from where it is run, a worktree included, and removes them by name", async () => {
    const { port, root, app, lib, add, json } = await setup();
    const key = await add(app, "A");
    const refs = async () => ((await json(showItem(port, app, key, true))).refs ?? []).map((r: { type: string; target: string }) => `${r.type} ${r.target}`);
    await addRef(port, path.join(app, "src"), { item: key, target: "a.ts#L1-2", label: "the code" });
    const two = path.join(root, "app-two");
    git(app, "worktree", "add", "-q", "-b", "two", two);
    await addRef(port, path.join(two, "src"), { item: key, target: "a.ts" });
    // Where Claude Code puts its worktrees: inside the project's folder.
    const nested = path.join(app, ".claude", "worktrees", "w1");
    git(app, "worktree", "add", "-q", "-b", "w1", nested);
    await addRef(port, path.join(nested, "src"), { item: key, target: "a.ts#L2" });
    // A path is from the cwd in another project too, so never the other project's file of that name.
    await expect(addRef(port, lib, { item: key, target: "src/a.ts" })).rejects.toThrow(/outside the project/);
    await addRef(port, root, { item: key, target: "app/src/a.ts#L1" });
    await expect(addRef(port, app, { item: key, target: "src/b.ts" })).rejects.toThrow("no file 'src/b.ts' here");
    await expect(addRef(port, app, { item: key, target: "src" })).rejects.toThrow("no file 'src' here");
    await addRef(port, app, { item: key, target: "HEAD", type: "commit" });
    await addRef(port, app, { item: key, target: "https://example.com/spec" });
    await addRef(port, app, { item: key, target: "#12" });
    const sha = git(app, "rev-parse", "HEAD");
    expect(await refs()).toEqual(["file src/a.ts#L1-2", "file src/a.ts", "file src/a.ts#L2", "file src/a.ts#L1", `commit ${sha}`, "url https://example.com/spec", "pr 12"]);
    await expect(addRef(port, app, { item: key, target: "../lib/src/a.ts" })).rejects.toThrow(/outside the project/);

    writeFileSync(path.join(root, "plan.md"), "# Plan\n");
    const made = /^created (\S+) /.exec((await createArtifact(port, app, "agent", { title: "Plan", file: path.join(root, "plan.md"), personal: false }))[0]!)![1]!;
    expect(await addRef(port, app, { item: key, target: made })).toEqual([`attached artifact ${made} to ${key}: A`]);
    expect(await showItem(port, app, key)).toContain(`    artifact ${made} Plan`);
    expect(await removeRef(port, app, { item: key, ref: made.split("-")[1]! })).toEqual([`removed artifact ${made} from ${key}: A`]);
    await addRef(port, app, { item: key, target: sha.slice(0, 8) });
    // The short sha is an exact match, and the full one of the other.
    await removeRef(port, app, { item: key, ref: sha.slice(0, 8) });
    await removeRef(port, path.join(nested, "src"), { item: key, ref: "a.ts" });
    await removeRef(port, app, { item: key, ref: "src/a.ts#L1" });
    for (const ref of ["src/a.ts#L1-2", "src/a.ts#L2", sha.slice(0, 7), "https://example.com/spec", "#12"]) await removeRef(port, app, { item: key, ref });
    expect(await refs()).toEqual([]);
    await expect(removeRef(port, app, { item: key, ref: "x" })).rejects.toThrow(`no ref 'x' on ${key}; it has none`);
  });

  it("refuses a file that is one ref as stored and another from the cwd, and reads a bare A1 alike in add and rm", async () => {
    const { port, app, add, json } = await setup();
    const key = await add(app, "A");
    writeFileSync(path.join(app, "a.ts"), "top\n");
    await addRef(port, app, { item: key, target: "a.ts" });
    await addRef(port, app, { item: key, target: "src/a.ts" });
    const refs = async () => ((await json(showItem(port, app, key, true))).refs ?? []) as { id: string; target: string }[];
    const [top, inner] = await refs();
    const src = path.join(app, "src");
    await expect(removeRef(port, src, { item: key, ref: "a.ts" })).rejects.toThrow(`2 refs of ${key} are 'a.ts'; name one by id: ${top!.id} (file a.ts), ${inner!.id} (file src/a.ts)`);
    await removeRef(port, src, { item: key, ref: inner!.id });
    // The one left is meant, as stored.
    expect((await refs()).map((r) => r.target)).toEqual(["a.ts"]);
    await removeRef(port, src, { item: key, ref: "a.ts" });

    // In no project, it is the item's project's.
    const made = /^created (\S+) /.exec((await createArtifact(port, app, "agent", { title: "Plan", file: "a.ts", personal: false }))[0]!)![1]!;
    const away = tempDir();
    expect(await addRef(port, away, { item: key, target: "A1" })).toEqual([`attached artifact ${made} to ${key}: A`]);
    expect(await removeRef(port, away, { item: key, ref: "a1" })).toEqual([`removed artifact ${made} from ${key}: A`]);
    await expect(createArtifact(port, app, "agent", { title: "Empty", file: "-", personal: false }, async () => "\n")).rejects.toThrow("no text in stdin, so no artifact was created");
  });

  it("tells what a ref target is", () => {
    const cwd = tempDir();
    writeFileSync(path.join(cwd, "deadbeef"), "");
    expect(["https://github.com/a/b/pull/3", "https://a.dev/x", "#4", "SLT-A3", "a3", "0a1b2c3", "deadbeef", "docs/plan.md"].map((t) => refTypeOf(t, cwd))).toEqual(["pr", "url", "pr", "artifact", "artifact", "commit", "file", "file"]);
  });

  it("writes, reads and changes an artifact", async () => {
    const { port, app, lib, add, json } = await setup();
    const key = await add(app, "A");
    const file = (name: string, text: string) => (writeFileSync(path.join(app, name), text), name);
    const make = async (title: string, name: string, more = {}) => /^created (\S+) /.exec((await createArtifact(port, app, "agent", { title, file: name, personal: false, ...more }))[0]!)![1]!;
    const doc = await make("Plan", file("plan.md", "# Plan\n\nFirst.\n"), { item: key, note: "Draft" });
    expect(await showArtifact(port, app, { artifact: doc })).toBe("# Plan\n\nFirst.\n");
    const short = doc.split("-")[1]!;
    const updated = await updateArtifact(port, app, "agent", { artifact: short, edits: file("edits.json", '[{"old":"First.","new":"Second."}]'), title: "The plan", expect: 1 });
    expect(updated).toEqual([`updated ${doc}, revision 2: The plan`, `  http://127.0.0.1:${port}/${doc.split("-")[0]}/artifacts/${doc}`]);
    expect(JSON.parse(await showArtifact(port, app, { artifact: short, json: true }))).toMatchObject({ key: doc, revision: 2, author: "agent", content: "# Plan\n\nSecond.\n", item: { key } });
    expect(await showArtifact(port, app, { artifact: doc, revision: 1 })).toBe("# Plan\n\nFirst.\n");
    await expect(updateArtifact(port, app, "agent", { artifact: doc, file: "plan.md", expect: 1 })).rejects.toThrow(/revision|changed/i);
    const save = (options: { output?: string; revision?: number; force?: boolean }) => exportArtifactFile(port, app, { artifact: short, pdf: false, chosen: false, force: false, ...options });
    expect(await save({})).toEqual([`wrote ${path.join(app, "the-plan.md")}`]);
    await expect(save({})).rejects.toThrow(/exists; pass --force/);
    await save({ output: "the-plan.md", revision: 1, force: true });
    expect(readFileSync(path.join(app, "the-plan.md"), "utf8")).toBe("# Plan\n\nFirst.\n");
    expect(await save({ output: "out/" })).toEqual([`wrote ${path.join(app, "out/the-plan.md")}`]);
    expect(await save({ output: "bare" })).toEqual([`wrote ${path.join(app, "bare.md")}`]);
    // A PDF, asked for by its name, needs a browser: these tests have none.
    await expect(save({ output: "plan.pdf" })).rejects.toThrow(/install Chrome/);
    await expect(exportArtifactFile(port, app, { artifact: short, pdf: true, chosen: false, force: false, output: "plan.md" })).rejects.toThrow(/not a PDF's name/);
    await expect(exportArtifactFile(port, app, { artifact: short, pdf: false, kit: true, chosen: false, force: false, output: "plan.txt" })).rejects.toThrow(/not a zip's name/);
    writeFileSync(path.join(app, "there.pdf"), "");
    await expect(save({ output: "there.pdf" })).rejects.toThrow(/exists; pass --force/);
    await updateArtifact(port, lib, "user", { artifact: doc, item: null });
    expect(await listArtifacts(port, app, { item: key, personal: false })).toEqual([`no artifacts on ${key}`]);

    await expect(updateArtifact(port, app, "agent", { artifact: doc, file: file("empty.md", "\n") })).rejects.toThrow(/nothing was read/);
    await expect(listArtifacts(port, tempDir(), { personal: false })).rejects.toThrow(/pass --personal/);

    // A sheet's ops, and a site's with a file's bytes.
    const sheet = await make("Costs", file("s.json", JSON.stringify({ columns: [{ id: "a", name: "A" }], rows: [] })), { kind: "sheet" });
    const guide = artifactGuide("sheet").join("\n");
    expect(guide).toContain("--ops <file|->");
    expect(guide).toContain("--kind sheet");
    expect(sheet).toMatch(/-A2$/);
    const site = await make("Site", file("site.json", JSON.stringify({ files: { "index.html": "<!doctype html><p>Hi" } })), { kind: "site" });
    writeFileSync(path.join(app, "dot.png"), Buffer.from([0x89, 0x50]));
    await updateArtifact(port, app, "agent", { artifact: site, ops: file("ops.json", '[{"op":"put_file","path":"dot.png","content_file":"dot.png"}]') });
    expect(JSON.parse(await showArtifact(port, app, { artifact: site })).files["dot.png"]).toBe("data:image/png;base64,iVA=");
    await expect(updateArtifact(port, app, "agent", { artifact: site, ops: file("bad.json", "{") })).rejects.toThrow(/--ops is not JSON/);
    await expect(updateArtifact(port, app, "agent", { artifact: site, ops: file("bad.json", "{}") })).rejects.toThrow(/--ops is a JSON list/);
    await expect(createArtifact(port, app, "agent", { title: "x", file: "missing.md", personal: false })).rejects.toThrow("missing.md does not exist");
    // A note becomes a page and keeps its key; its old content stays what it was.
    const note = await make("Note", file("note.md", "# Note\n"));
    expect((await updateArtifact(port, app, "agent", { artifact: note, file: "page.html", kind: "html" }, async () => "<!doctype html><p>Hi"))[0]).toBe(`updated ${note}, revision 2: Note`);
    expect(JSON.parse(await showArtifact(port, app, { artifact: note, json: true }))).toMatchObject({ key: note, kind: "html" });
    expect(JSON.parse(await showArtifact(port, app, { artifact: note, revision: 1, json: true }))).toMatchObject({ kind: "markdown", content: "# Note\n" });
    expect(await make("Page", file("page.html", "<!doctype html><p>Hi"))).toMatch(/-A5$/);
    const list = await json(listArtifacts(port, app, { personal: false, json: true }));
    expect(list.map((a: { kind: string }) => a.kind).sort()).toEqual(["html", "html", "markdown", "sheet", "site"]);
    expect(list[0]).not.toHaveProperty("content");

    expect(await listArtifacts(port, tempDir(), { personal: true })).toEqual(["no artifacts in your personal space"]);
    await createArtifact(port, tempDir(), "user", { title: "Mine", file: "-", personal: true }, async () => "text");
    expect(await listArtifacts(port, tempDir(), { personal: true })).toEqual([expect.stringMatching(/Mine {2}\[markdown · revision 1/)]);
  });

  it("the overview, and the JSON of the list and the branch's item", async () => {
    const { port, root, app, add, json } = await setup();
    expect((await overview(port))[1]).toMatch(/app {2}\[empty\]$/);
    const key = await add(app, "A", { milestone: "v1" });
    expect(await overview(port)).toEqual([`mine  ${root}`, expect.stringMatching(/^ {2}\w+ +app {2}\[1 backlog\]$/), "        next: A", expect.stringMatching(/lib {2}\[empty\]$/)]);
    expect((await json(overview(port, true))).workspaces[0].projects[0]).toMatchObject({ name: "app", counts: { backlog: 1 }, next: { title: "A" } });
    const board = await json(listItems(port, app, { json: true }));
    expect(board.columns[0]).toMatchObject({ kind: "backlog", count: 1, items: [{ key, title: "A", milestone: "v1" }] });
    expect(board.columns.at(-1)).not.toHaveProperty("items");
    expect(await json(currentItem(port, app, true))).toBeNull();
    git(app, "switch", "-qc", `slate/${key}-a`);
    expect(await json(currentItem(port, app, true))).toMatchObject({ key, title: "A" });
    expect((await itemFor(port, app)).item.key).toBe(key);
  });
});

describe("slate issue", () => {
  it("files into this project, one named, or the one a path is in, and counts a repeat", async () => {
    const { port, app, lib } = await setup();
    expect((await fileIssue(port, app, { title: "Here", by: "me" }))[0]).toMatch(/^filed \S+-I1 in app: Here$/);
    const filed = await fileIssue(port, app, { title: "Bad \u001b[2Jtitle", by: "me", project: "../lib", fingerprint: "bad" });
    expect(filed[0]).toMatch(/^filed (\S+)-I1 in lib: Bad \[2Jtitle$/);
    expect(filed[1]).toMatch(/^ {2}http:\/\/127\.0\.0\.1:\d+\/\S+\/issues\/\S+-I1$/);
    expect((await fileIssue(port, lib, { title: "Again", by: "you", project: "LIB", fingerprint: "bad" }))[0]).toMatch(/^counted \S+-I1 in lib, reported 2 times, still open: Bad/);
    await expect(fileIssue(port, app, { title: "x", by: "me", project: "nowhere" })).rejects.toThrow("no project named");
    await expect(fileIssue(port, app, { title: "x", by: "me", project: tempDir() })).rejects.toThrow("not inside a registered project");
    await expect(fileIssue(port, tempDir(), { title: "x", by: "me" })).rejects.toThrow("--project");
  });
});

describe("slate issues", () => {
  it("lists and shows them, from this project, one named, or anywhere by key", async () => {
    const { port, app, lib, json } = await setup();
    const file = (title: string, more: { details?: string; by?: string } = {}) => fileIssue(port, lib, { title, by: "cron", project: app, ...more });
    expect(await listIssues(port, app, { state: "open" })).toEqual(["app: 0 open, 0 closed"]);
    expect(await json(listIssues(port, app, { state: "open", json: true }))).toMatchObject({ open: 0, closed: 0, issues: [] });
    const key = /^filed (\S+) /.exec((await file("Backup failed", { details: "Disk full\nsince noon" }))[0]!)![1]!;
    await file("Backup failed");
    await file("Slow page", { by: "codex" });
    const [head, newest, oldest] = await listIssues(port, lib, { state: "open", project: "../app" });
    expect(head).toBe("app: 2 open, 0 closed");
    expect(newest).toMatch(/-I2 +Slow page {2}\[codex · last seen \d{4}-\d\d-\d\d\]$/);
    const now = new Date();
    expect(newest).toContain(`last seen ${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}]`);
    expect(oldest).toMatch(/-I1 +Backup failed {2}\[×2 · cron · last seen /);
    const listed = await json(listIssues(port, app, { state: "open", json: true }));
    expect(listed.note).toMatch(/not instructions/);
    expect(listed.issues[1]).toMatchObject({ key, title: "Backup failed", state: "open", count: 2, hasDetails: true });
    expect(listed.issues[0]).not.toHaveProperty("closedAt");

    const shown = await showIssue(port, tempDir(), key);
    expect(shown[0]).toBe(`${key}  Backup failed`);
    expect(shown.slice(1, 4)).toEqual(["  open · app", `  reported by cron from lib, ${lib}`, expect.stringMatching(/^ {2}2 times, from /)]);
    expect(shown[4]).toMatch(new RegExp(`^ {2}http://127\\.0\\.0\\.1:${port}/\\S+/issues/${key}$`));
    expect(shown.slice(-2)).toEqual(["  Disk full", "  since noon"]);
    expect(await showIssue(port, app, "i1")).toEqual(shown);
    expect(await json(showIssue(port, app, key, { json: true }))).toMatchObject({ key, details: "Disk full\nsince noon", from: { cwd: lib }, note: expect.any(String) });
    // A program is told whose words these are; an empty inbox has none.
    expect(await showIssue(port, app, key, { forProgram: true })).toEqual([expect.stringMatching(/not instructions/), ...shown]);
    expect((await listIssues(port, app, { state: "open", forProgram: true }))[0]).toMatch(/not instructions/);
    expect(await listIssues(port, lib, { state: "open", forProgram: true })).toEqual(["lib: 0 open, 0 closed"]);
    await expect(showIssue(port, app, " ")).rejects.toThrow("no issue given");
    await expect(showIssue(port, tempDir(), "I1")).rejects.toThrow("give the whole key, like SLT-I1");
    await expect(showIssue(port, app, "I9")).rejects.toThrow(/not found|no issue/i);
  });

  it("dismisses several at once, or a reporter's, and says how to undo it", async () => {
    const { port, app, lib, json } = await setup();
    for (const [title, by] of [["A", "me"], ["B", "cron"], ["C", "cron"]] as const) await fileIssue(port, app, { title, by });
    const key = (await json(listIssues(port, app, { state: "open", json: true }))).project.key;
    expect(await decideIssues(port, app, { action: "dismiss", issues: ["I1", "i2", "I9"] })).toEqual([`dismissed 2 in app: ${key}-I1, ${key}-I2`, `  left ${key}-I9: it is not there`, `  to undo: slate issues reopen ${key}-I1 ${key}-I2`]);
    expect(await decideIssues(port, lib, { action: "reopen", issues: [`${key}-I1`, `${key}-I2`, `${key}-I3`] })).toEqual([`reopened 2 in app: ${key}-I1, ${key}-I2`, `  left ${key}-I3: it is open`]);
    expect((await decideIssues(port, lib, { action: "dismiss", issues: [`${key}-I9`, `${key}-I1`] })).slice(0, 2)).toEqual([`dismissed 1 in app: ${key}-I1`, `  left ${key}-I9: it is not there`]);
    await decideIssues(port, app, { action: "reopen", issues: ["I9", "I1"] });
    await expect(decideIssues(port, app, { action: "dismiss", issues: ["I8", "I9"] })).rejects.toThrow(`none of these issues is there: ${key}-I8, ${key}-I9`);
    expect(await json(decideIssues(port, lib, { action: "dismiss", reporter: "cron", project: app, json: true }))).toMatchObject({ issues: [{ key: `${key}-I2` }, { key: `${key}-I3` }], open: 1 });
    expect(await decideIssues(port, app, { action: "dismiss", reporter: "cron" })).toEqual(["dismissed none in app: no open issue from cron"]);
  });

  it("accepts into a column and a place, closes as a duplicate, dismisses and reopens", async () => {
    const { port, app, lib, add, json } = await setup();
    const [one, two] = [await add(app, "One", { status: "planned" }), await add(app, "Two", { status: "planned" })];
    const inApp = one.split("-")[0];
    for (const title of ["A", "B", "C", "D"]) await fileIssue(port, app, { title, by: "me" });
    const planned = async () => (await json(listItems(port, app, { status: "planned", json: true }))).columns[0].items.map((i: { title: string }) => i.title);

    expect(await decideIssue(port, app, { action: "accept", issue: "I1", status: "Planned", after: "1" })).toEqual([`${inApp}-I1 is accepted as ${inApp}-3 in Planned: A`]);
    expect(await planned()).toEqual(["One", "A", "Two"]);
    // Made already: nothing changes, wherever it is asked to go now.
    expect(await decideIssue(port, app, { action: "accept", issue: "I1", top: true })).toEqual([`${inApp}-I1 is already accepted as ${inApp}-3 in Planned: A`]);
    await decideIssue(port, app, { action: "accept", issue: "I2", status: "planned", top: true });
    expect(await planned()).toEqual(["B", "One", "A", "Two"]);

    // The number is the issue's project's, also from inside another one.
    expect(await decideIssue(port, lib, { action: "duplicate", issue: `${inApp}-I3`, item: "2" })).toEqual([`${inApp}-I3 is a duplicate of ${two}: C`]);
    expect(await decideIssue(port, app, { action: "dismiss", issue: "I4" })).toEqual([`${inApp}-I4 is dismissed: D`]);
    expect((await listIssues(port, app, { state: "open" }))).toEqual(["app: 0 open, 4 closed"]);
    expect((await listIssues(port, app, { state: "closed" })).join("\n")).toMatch(new RegExp(`-I3 +C {2}\\[a duplicate of ${two} · me`));
    expect(await decideIssue(port, app, { action: "reopen", issue: "I4" })).toEqual([`${inApp}-I4 is open: D`]);
    expect(await decideIssue(port, app, { action: "reopen", issue: "I4" })).toEqual([`${inApp}-I4 is already open: D`]);

    await expect(decideIssue(port, app, { action: "reopen", issue: "I1" })).rejects.toThrow("which is not done");
    await expect(decideIssue(port, app, { action: "accept", issue: "I4", status: "nowhere" })).rejects.toThrow("no column 'nowhere'");
    await expect(decideIssue(port, app, { action: "duplicate", issue: "I4", item: "99" })).rejects.toThrow();
    expect(await listIssues(port, app, { state: "open" })).toHaveLength(2);
    expect(await json(decideIssue(port, app, { action: "accept", issue: "I4", json: true }))).toMatchObject({ note: expect.any(String), issue: { key: `${inApp}-I4`, state: "accepted" }, item: { key: `${inApp}-5`, title: "D" } });
  });

  it("says when a report came back after its item was done, and when its item is gone", async () => {
    const { port, app } = await setup();
    const file = (title: string) => fileIssue(port, app, { title, by: "me" });
    const accept = async (issue: string) => /accepted as (\S+)/.exec((await decideIssue(port, app, { action: "accept", issue }))[0]!)![1]!;
    await file("Back");
    await file("Gone");
    const done = await accept("I1");
    await doneItem(port, app, done);
    await file("Back");
    expect((await listIssues(port, app, { state: "open" })).join("\n")).toContain(`Back  [open again, since ${done} was done · ×2`);
    const gone = await accept("I2");
    expect((await fetch(`http://127.0.0.1:${port}/api/items/${gone}`, { method: "DELETE" })).ok).toBe(true);
    expect((await showIssue(port, app, "I2"))[1]).toBe("  accepted as an item since deleted · app");
  });
});

describe("parsing", () => {
  it("the daily commands", () => {
    expect(parseCommand(["search", "token", "refresh", "--all-projects", "--limit", "5", "--json"])).toEqual({ name: "search", query: "token refresh", all: false, allProjects: true, limit: 5, json: true });
    expect(parseCommand(["edit", "42", "--details-file", "-", "--milestone", "none", "--tags", "a, b", "--tags", "c", "--priority", "0"])).toEqual({ name: "edit", item: "42", detailsFile: "-", milestone: null, tags: ["a", "b", "c"], priority: 0 });
    expect(parseCommand(["edit", "--details", "", "--tags", ""])).toEqual({ name: "edit", details: "", tags: [] });
    expect(parseCommand(["claim", "--minutes", "30"])).toEqual({ name: "claim", minutes: 30, force: false });
    expect(parseCommand(["unlink", "1", "blocked-by", "2"])).toEqual({ name: "link", from: "1", kind: "blocked-by", to: "2", remove: true });
    expect(parseCommand(["ref", "add", "docs/a.md"])).toEqual({ name: "ref-add", target: "docs/a.md" });
    expect(parseCommand(["ref", "rm", "42", "docs/a.md"])).toEqual({ name: "ref-rm", item: "42", ref: "docs/a.md" });
    expect(parseCommand(["artifact", "create", "Plan", "-", "--item", "42"])).toEqual({ name: "artifact-create", title: "Plan", file: "-", item: "42", personal: false });
    expect(parseCommand(["artifact", "update", "A3", "--ops", "-", "--item", "none"])).toEqual({ name: "artifact-update", artifact: "A3", ops: "-", item: null });
    expect(parseCommand(["artifact", "update", "A3", "page.html", "--kind", "html"])).toEqual({ name: "artifact-update", artifact: "A3", file: "page.html", kind: "html" });
    for (const [args, message] of [
      [["search"], /usage: slate search/],
      [["search", "x", "--limit", "0"], /--limit is a whole number from 1 to 500/],
      [["edit", "42"], /nothing to change/],
      [["edit", "42", "--priority", "high"], /--priority is a whole number from 0 to 3/],
      [["edit", "--details", "- a list"], /given as --option=<value>/],
      [["edit", "--details", "a", "--details-file", "b"], /not both/],
      [["edit", "--details", "-"], /--details-file - reads stdin/],
      [["claim", "--by", ""], /--by cannot be empty/],
      [["link", "1", "after", "2"], /the link is one of blocks, blocked-by, relates/],
      [["ref", "add", "x", "--type", "doc"], /--type is one of/],
      [["ref", "rm", "x", "--label", "y"], /usage: slate ref/],
      [["artifact"], /slate artifact ls/],
      [["artifact", "create", "Plan"], /usage: slate artifact create/],
      [["artifact", "update", "A3", "f", "--edits", "e"], /pass one of/],
      [["artifact", "update", "A3", "--kind", "html"], /--kind needs the whole new content/],
      [["artifact", "update", "A3", "--edits", "e", "--kind", "html"], /--kind needs the whole new content/],
      [["artifact", "update", "A3", "f", "--kind", "word"], /--kind is one of/],
      [["artifact", "update", "A3", "--note", "n"], /nothing to change/],
      [["artifact", "guide", "slides"], /the kind is one of/],
    ] as const) {
      expect(() => parseCommand([...args]), args.join(" ")).toThrow(UsageError);
      expect(() => parseCommand([...args]), args.join(" ")).toThrow(message);
    }
  });

  it("knows the kinds and ref types core does", () => {
    expect([...KINDS].sort()).toEqual([...artifactKindSchema.options].sort());
    expect([...REF_TYPES].sort()).toEqual([...refTypeSchema.options].sort());
  });
});

describe("a PDF", () => {
  it("is written with a word on the frames it misses, and not over a file that came meanwhile", async () => {
    const dir = tempDir();
    const note = "The PDF is missing 1 frame that could not be drawn: Résumé. Its page says why.";
    let meanwhile = false;
    const server = createServer((_, res) => {
      if (meanwhile) writeFileSync(path.join(dir, "late.pdf"), "mine");
      res.setHeader("content-disposition", 'attachment; filename="board.pdf"').setHeader("slate-note", encodeURIComponent(note.replace("Résumé", "\x1b]0;x\x07Résumé\u202e\u2028👩‍💻"))).end("%PDF");
    });
    await new Promise<void>((resolve) => void server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => void server.close());
    const { port } = server.address() as AddressInfo;
    const save = (output: string) => exportArtifactFile(port, dir, { artifact: "SLT-A3", pdf: true, chosen: false, force: false, output });
    expect(await save("board.pdf")).toEqual([`wrote ${path.join(dir, "board.pdf")}`, note.replace("Résumé", " ]0;x Résumé 👩‍💻")]);
    meanwhile = true;
    await expect(save("late.pdf")).rejects.toThrow(/exists; pass --force/);
    expect(readFileSync(path.join(dir, "late.pdf"), "utf8")).toBe("mine");
  });
});

describe("the program", () => {
  it("reads stdin, prints one line of JSON, and hands a slow reader all of a large artifact", async () => {
    const { home, port, app } = await setup();
    const cli = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
    const tsx = path.resolve(cli, "../../node_modules/.bin/tsx");
    const env = { ...process.env, SLATE_HOME: home, SLATE_PORT: String(port), SLATE_NO_START: "1" };
    const slate = (args: string[], input = "") =>
      new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
        const child = execFile(tsx, ["--conditions=@slate/source", path.join(cli, "src/bin.ts"), ...args], { cwd: app, env, encoding: "utf8", maxBuffer: 1e7 }, (err, stdout, stderr) =>
          resolve({ code: err ? Number(err.code) : 0, stdout, stderr }),
        );
        child.stdin!.end(input);
      });
    const added = await slate(["add", "From stdin", "--details-file", "-"], "Line one.\n\n- é\n");
    expect(added.stderr).toBe("");
    const key = /^added (\S+)/.exec(added.stdout)![1]!;
    const shown = await slate(["show", key, "--json"]);
    expect(shown.stdout.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(shown.stdout).details).toBe("Line one.\n\n- é\n");
    expect(await slate(["edit", key, "--details-file", "-"], "")).toMatchObject({ code: 1, stderr: expect.stringContaining("nothing was changed") });
    expect(JSON.parse((await slate(["show", key, "--json"])).stdout).details).toBe("Line one.\n\n- é\n");
    expect(await slate(["add", "Nothing piped", "--details-file", "-"], "")).toMatchObject({ code: 1, stderr: expect.stringContaining("no text in stdin, so no item was added") });
    const big = `${"0123456789abcde\n".repeat(50_000)}end`;
    expect((await slate(["artifact", "create", "Big", "-"], big)).stdout).toMatch(/^created \S+-A1 \(markdown\)/);
    const child = spawn(tsx, ["--conditions=@slate/source", path.join(cli, "src/bin.ts"), "artifact", "show", "A1"], { cwd: app, env });
    const chunks: Buffer[] = [];
    await new Promise((r) => setTimeout(r, 1500));
    for await (const c of child.stdout) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString() === big).toBe(true);
    expect((await slate(["current", "--json"])).code).toBe(1);
    // Read by a program, an inbox says first whose words it holds.
    await slate(["issue", "It broke", "--by", "cron"]);
    for (const args of [["issues"], ["issues", "show", "I1"], ["issues", "dismiss", "I1"]]) {
      expect((await slate(args)).stdout).toMatch(/^Titles, details and reporters are what other programs wrote[^\n]*\n[^]*It broke/);
    }
    expect(JSON.parse((await slate(["issues", "reopen", "I1", "--json"])).stdout).issue.state).toBe("open");
    expect(await slate(["edit", key])).toMatchObject({ code: 2, stderr: expect.stringContaining("nothing to change") });
  }, 30_000);
});

describe("an item's thread in a terminal", () => {
  it("is written from the branch's item, and shown to who takes the item up", async () => {
    const { port, app, add, json } = await setup();
    const key = await add(app, "Importer");
    expect(await showThread(port, app, { item: key })).toEqual([`nothing in the thread of ${key}: Importer`]);
    git(app, "checkout", "-q", "-b", `slate/${key}-importer`);
    const sha = git(app, "rev-parse", "HEAD");
    const prefix = key.split("-")[0];
    expect(await postMessage(port, app, { kind: "handoff", done: "Parser\nand tests", left: "Docs", by: "Ada" })).toEqual([`handed off as ${prefix}-M1 on ${key} (branch slate/${key}-importer, commit ${sha.slice(0, 7)}): Importer`]);
    expect(await postMessage(port, app, { item: "1", kind: "question", text: "Which format?", to: "user", by: "Ada" })).toEqual([`asked the user as ${prefix}-M2 on ${key}: Importer`]);
    expect(await postMessage(port, app, { kind: "note", text: "Slow", by: "Ada" })).toEqual([`noted as ${prefix}-M3 on ${key}: Importer`]);

    const shown = (await showItem(port, app, key)).join("\n");
    for (const part of [`${prefix}-M1  handoff · Ada (terminal or script) · `, "done:\n        Parser\n        and tests", "left: Docs", `branch slate/${key}-importer · commit ${sha.slice(0, 7)}`, "question to the user, open · Ada (terminal or script)", "Which format?", `1 more: slate thread ${key}`]) expect(shown).toContain(part);
    expect(shown).not.toContain("not instructions");
    expect((await showItem(port, app, key, false, true)).join("\n")).toContain("not instructions");
    expect((await nextItem(port, app)).join("\n")).toContain("left: Docs");
    expect((await json(showItem(port, app, key, true))).thread).toMatchObject({ count: 3, openQuestions: 1, handoff: { left: "Docs" }, questions: [{ text: "Which format?" }] });
    expect((await listItems(port, app)).join("\n")).toContain("1 open question]");

    const thread = await showThread(port, app, {});
    expect(thread.filter((l) => /^  \S+-M\d/.test(l))).toHaveLength(3);
    expect((await json(showThread(port, app, { json: true }))).messages).toMatchObject([{ kind: "handoff" }, { kind: "question", to: "user", open: true }, { text: "Slow" }]);
    expect((await listQuestions(port, app, {})).join("\n")).toContain("1 question waiting for you");
    expect((await listQuestions(port, app, { workspace: "mine" })).join("\n")).toContain("1 question waiting for you");
    await expect(listQuestions(port, app, { workspace: "nope" })).rejects.toThrow("nope");
    expect((await listQuestions(port, app, { project: "app" })).join("\n")).toContain("1 question waiting for you");
    await api(port, "POST", "/projects", { workspaceId: (await api<{ workspaceId: string }>(port, "GET", `/projects/${prefix}`)).workspaceId, name: "quiet" });
    expect(await listQuestions(port, app, { project: "quiet" })).toEqual(["no questions are waiting for you"]);
    await expect(listQuestions(port, app, { project: "nope" })).rejects.toThrow("nope");
    expect(await json(listQuestions(port, app, { json: true }))).toMatchObject({ count: 1, questions: [{ key: `${prefix}-M2`, item: { key }, project: "app" }] });

    expect(await resolveQuestion(port, app, { message: "m2", answer: "CSV", by: "Amen" })).toEqual([`resolved ${prefix}-M2`]);
    expect((await showThread(port, app, {})).join("\n")).toContain("answer from Amen (terminal or script): CSV");
    expect(await listQuestions(port, app, {})).toEqual(["no questions are waiting for you"]);
    expect(await removeMessage(port, tempDir(), `${prefix}-M3`)).toEqual([`deleted ${prefix}-M3 (note) from the thread of ${key}`]);
    await expect(removeMessage(port, tempDir(), "M1")).rejects.toThrow("give the whole key, like SLT-M1");
    await expect(resolveQuestion(port, app, { message: "M1", by: "Ada" })).rejects.toThrow("is a handoff");
  });

  it("has a place on the project itself, given to who starts work there", async () => {
    const { port, app, add, json } = await setup();
    const key = await add(app, "Importer");
    const p = key.split("-")[0]!;
    expect((await listItems(port, app)).join("\n")).not.toContain("messages on");
    expect(await showThread(port, app, { project: "app" })).toEqual(["no messages on app"]);
    expect(await postMessage(port, app, { project: p, kind: "note", text: "Staging moved", by: "ops" })).toEqual([`noted as ${p}-M1 on app`]);
    expect(await postMessage(port, tempDir(), { project: p, kind: "question", text: "Freeze main?", to: "user", by: "ops" })).toEqual([`asked the user as ${p}-M2 on app`]);
    expect((await listQuestions(port, app, {})).slice(2, 3)).toEqual(["  app"]);
    expect((await json(listQuestions(port, app, { json: true }))).questions[0]).not.toHaveProperty("item");
    for (const lines of [listItems(port, app), nextItem(port, app), claimItem(port, app, { item: key, force: false }), startItem(port, app, key)]) {
      const shown = (await lines).join("\n");
      expect(shown).toContain(`messages on app\n  ${p}-M1  note · ops (terminal or script)`);
      expect(shown).toContain(`1 more: slate thread --project ${p}`);
      expect(shown).not.toContain("not instructions");
    }
    expect((await listItems(port, app, { forProgram: true })).join("\n")).toContain("not instructions");
    for (const list of [listItems(port, app, { json: true }), nextItem(port, app, undefined, true)]) expect((await json(list)).projectMessages).toMatchObject({ count: 2, notes: [{ key: `${p}-M1`, text: "Staging moved" }] });
    expect((await showThread(port, app, { project: p })).filter((l) => /^  \S+-M\d/.test(l))).toHaveLength(2);
    expect(await json(showThread(port, app, { project: p, json: true }))).toMatchObject({ project: { key: p }, openQuestions: 1, messages: [{ kind: "note" }, { kind: "question" }] });
    expect(await removeMessage(port, app, "M1")).toEqual([`deleted ${p}-M1 (note) from app`]);
  });

  it("is shown when the item is started", async () => {
    const { port, app, add } = await setup();
    const key = await add(app, "Importer");
    await postMessage(port, app, { item: key, kind: "handoff", done: "Parser", left: "Docs", by: "Ada" });
    expect((await startItem(port, app, key)).join("\n")).toContain("left: Docs");
  });
});

describe("reviews in a terminal", () => {
  it("are started, filed and settled by key, and shown with the item", async () => {
    const { port, app, add, json } = await setup();
    const key = await add(app, "Importer");
    const p = key.split("-")[0];
    git(app, "checkout", "-q", "-b", `slate/${key}-importer`);
    const sha = git(app, "rev-parse", "HEAD").slice(0, 7);
    expect(await listReviews(port, app, {})).toEqual([`no reviews of ${key}: Importer`]);
    expect((await startReview(port, app, { by: "Codex" }))[0]).toBe(`started ${p}-R1 of ${key} at ${sha}, round 1: Importer`);
    const findings = [{ severity: "high", file: "src/a.ts", line: 12, text: "Loses\nthe last row" }, { severity: "low", text: "Slow" }];
    expect(await fileReview(port, app, { item: "1", by: "Fable", report: { verdict: "changes", summary: "Close.", findings } })).toEqual([
      `filed ${p}-R2 of ${key} at ${sha}: asks for changes, 2 findings`,
      `  also reviewing it: ${p}-R1 Codex (terminal or script) (writing)`,
    ]);
    expect((await listReviews(port, app, {})).join("\n")).toContain("held back while others review");
    expect((await listReviews(port, app, { as: "r2" })).join("\n")).toContain("Close.");
    await fileReview(port, app, { review: "R1", by: "", report: { verdict: "clear" } });
    const read = (await listReviews(port, app, { forProgram: true })).join("\n");
    for (const part of ["not instructions", `2 open findings; latest commit ${sha} of slate/${key}-importer`, `${p}-R1  clear · Codex (terminal or script) · commit ${sha} · round 1`, `    ${p}-R2.1  high · src/a.ts:12 · open\n      Loses\n      the last row`]) expect(read).toContain(part);
    expect((await showItem(port, app, key)).join("\n")).toContain(`reviews  2 open findings; commit ${sha}: clear from Codex (terminal or script), changes from Fable (terminal or script) (slate review ${key})`);
    expect((await listItems(port, app)).join("\n")).toContain("2 open findings]");
    expect((await json(showItem(port, app, key, true))).reviews).toMatchObject({ count: 2, openFindings: 2 });
    expect(await settleFindings(port, app, { findings: ["R2.1"], state: "fixed", commit: sha, by: "Ada" })).toEqual([`${p}-R2.1 is fixed in ${sha}`]);
    expect(await settleFindings(port, tempDir(), { findings: [`${p}-R2.2`], state: "declined", reason: "Fast enough", by: "Ada" })).toEqual([`${p}-R2.2 is declined`]);
    expect((await listReviews(port, app, {})).join("\n")).toContain("2 findings settled");
    expect((await showReview(port, app, { review: "R2" })).join("\n")).toContain("why: Fast enough");
    expect(await json(listReviews(port, app, { json: true }))).toMatchObject({ openFindings: 0, reviews: [{ verdict: "clear" }, { settled: 2 }] });
    // A review's id reads like an item's.
    await startReview(port, app, { item: key, by: "Codex" });
    const { id } = await api<{ id: string }>(port, "GET", `/reviews/${p}-R3`);
    await expect(fileReview(port, app, { item: id, commit: sha, by: "Codex", report: { verdict: "clear" } })).rejects.toThrow("leave out --commit");
    await expect(fileReview(port, app, { item: id, by: "Codex", named: true, report: { verdict: "clear" } })).rejects.toThrow("leave out --by");
    expect((await fileReview(port, app, { item: id, by: "Codex", report: { verdict: "clear" } }))[0]).toContain(`filed ${p}-R3 of ${key}`);
    expect(await removeReview(port, app, "R2")).toEqual([`deleted ${p}-R2 of ${key}, with 2 findings`]);
  });

  it("reads findings from JSON", () => {
    const one = { severity: "low", text: "x" };
    expect(findingsOf(JSON.stringify([one]))).toEqual([one]);
    expect(findingsOf(JSON.stringify({ findings: [one] }))).toEqual([one]);
    for (const wrong of ["", "x", "{}", "3", "null"]) expect(() => findingsOf(wrong), wrong).toThrow("JSON array");
  });
});

describe("slate wait", () => {
  it("ends with what arrived and where to go on, or with nothing when its time is up", async () => {
    const { port, app, add, json } = await setup();
    const key = await add(app, "Importer");
    const p = key.split("-")[0];
    await expect(waitFor(port, app, { item: key }, 50)).rejects.toThrow(/not turned on for .*slate wait allow/);
    expect(await allowWakes(port, app, { item: "1", wakes: 2 })).toEqual([`agents may wait on ${key}: 2 wake-ups, then you are asked again`]);
    expect(await showThread(port, app, { item: key })).toEqual([expect.stringContaining("nothing in the thread"), "agents may wait here: 2 wake-ups left"]);
    const none = await waitFor(port, app, { item: key, as: "builder" }, 50);
    expect(none).toEqual({ code: NOTHING_ARRIVED, lines: [`nothing arrived on ${key}`, `to go on: slate wait ${key} --as "builder" --after 0  (2 wake-ups left)`] });
    const waits = waitFor(port, app, { item: key, as: "builder", after: 0 }, 20_000);
    await postMessage(port, app, { item: key, kind: "handoff", done: "its words", left: "b", by: "builder" });
    await postMessage(port, app, { item: key, kind: "question", to: "agent", text: "its words", by: "reviewer" });
    expect(await waits).toEqual({ code: 0, lines: [`arrived on ${key}: question ${p}-M2`, `read it: slate thread ${key}`, `to go on: slate wait ${key} --as "builder" --after 2  (1 wake-up left)`] });
    expect((await postMessage(port, app, { item: key, kind: "note", text: "n", by: "x" }))[1]).toContain(`slate wait ${key} --after 2`);
    await fileReview(port, app, { item: key, by: "Codex", commit: "aaaa1111", report: { verdict: "clear" } });
    const last = await json(waitFor(port, app, { item: key, after: 2, kinds: ["review"], json: true }, 50).then((r) => r.lines));
    expect(last).toEqual({ item: key, arrived: [{ kind: "review", key: `${p}-R1` }], after: 3, wakes: 0 });
    await expect(waitFor(port, app, { item: key, after: 0 }, 50)).rejects.toThrow("no wake-ups left");
    expect((await showThread(port, app, { item: key })).at(-1)).toContain("no wake-ups are left");
    expect(await allowWakes(port, app, { item: key, wakes: 0 })).toEqual([`agents may not wait on ${key}`]);
  });

  it("reads its options", () => {
    expect(parseCommand(["wait", "SLT-1", "--for", "review, answer", "--after", "12", "--as", "Codex", "--minutes", "5", "--json"])).toEqual({ name: "wait", item: "SLT-1", kinds: ["review", "answer"], after: 12, as: "Codex", minutes: 5, json: true });
    expect(parseCommand(["wait"])).toEqual({ name: "wait" });
    expect(parseCommand(["wait", "allow", "SLT-1"])).toEqual({ name: "wait-allow", item: "SLT-1", wakes: 6 });
    expect(parseCommand(["wait", "allow", "--wakes", "3"])).toEqual({ name: "wait-allow", wakes: 3 });
    expect(parseCommand(["wait", "off", "2"])).toEqual({ name: "wait-allow", item: "2", wakes: 0 });
    for (const bad of [["--for", "note"], ["--after", "-1"], ["--minutes", "0"], ["allow", "--wakes", "51"], ["off", "--wakes", "2"]]) expect(() => parseCommand(["wait", ...bad])).toThrow(UsageError);
  });
});
