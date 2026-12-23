import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Store, createServices } from "../src/index.js";
import { commit, initRepo } from "./git-helpers.js";
import { codeOf, errorOf, gitRepo, mkdirs, setup, tempDir, write } from "./helpers.js";

/** setup() plus a project without a repository, its folder under `managed`. */
function withTrip() {
  const managed = path.join(tempDir(), "projects");
  const s = setup({ projectsRoot: managed });
  const trip = s.services.projects.create({ name: "Trip" });
  s.events.length = 0;
  return { ...s, managed, trip };
}

describe("a project without a repository", () => {
  it("is made with no path, in a folder of slate's own", () => {
    const { services, workspace, managed, trip } = withTrip();
    expect(trip).toMatchObject({ name: "Trip", noRepository: true, missing: false, workspaceId: workspace.id, path: path.join(managed, trip.id) });
    expect(existsSync(trip.path)).toBe(true);
    expect(services.projects.list().find((p) => p.name === "app")!.noRepository).toBe(false);
  });

  it("refuses a name its workspace has, in any case, so a retry makes no second board", () => {
    const { services, root, workspace, managed, trip } = withTrip();
    const before = readdirSync(managed);
    const err = errorOf(() => services.projects.create({ name: " tRIP" }));
    expect(err).toMatchObject({ code: "conflict", data: { projectId: trip.id, key: trip.key } });
    expect(err.message).toContain(`'Trip' (${trip.key})`);
    services.projects.archive({ id: trip.id, archived: true });
    expect(errorOf(() => services.projects.create({ name: "Trip" })).message).toContain("archived");
    // One made from a folder counts too.
    expect(codeOf(() => services.projects.create({ name: "App" }))).toBe("conflict");
    expect(readdirSync(managed)).toEqual(before);
    // Elsewhere the name is free, and a folder's project keeps its suffix.
    const work = services.workspaces.create({ name: "work", rootPath: tempDir() });
    expect(services.projects.create({ name: "Trip", workspaceId: work.id }).name).toBe("Trip");
    expect(services.projects.create({ name: "Trip", workspaceId: workspace.id, path: mkdirs(root, "trip") }).name).toBe("Trip-2");
  });

  it("is found from a cwd inside its folder, which is no repository's", () => {
    const { services, trip } = withTrip();
    expect(services.projects.resolve(mkdirs(trip.path, "notes")).project?.id).toBe(trip.id);
    expect(errorOf(() => services.projects.update({ id: trip.id, path: trip.path })).message).toMatch(/a repository must be outside it/);
    expect(services.projects.get(trip.id)).toMatchObject({ noRepository: true, path: trip.path });
  });

  it("is next to slate.db by default", () => {
    const home = tempDir();
    const store = Store.open({ home });
    const services = createServices(store);
    services.workspaces.create({ name: "w", rootPath: tempDir() });
    const trip = services.projects.create({ name: "Trip" });
    expect(trip.path).toBe(path.join(home, "projects", trip.id));
    store.close();
  });

  it("goes in the workspace given, else the only one; a failed creation leaves no folder", () => {
    const { services, managed } = withTrip();
    const work = services.workspaces.create({ name: "work", rootPath: tempDir() });
    expect(services.projects.create({ name: "Hiring", workspaceId: work.id }).workspaceId).toBe(work.id);
    const before = readdirSync(managed);
    expect(errorOf(() => services.projects.create({ name: "Lost" })).message).toMatch(/personal \(.+\), work \(/);
    expect(codeOf(() => services.projects.create({ name: "Lost", workspaceId: work.id, key: "TOOLONG" }))).toBe("invalid_argument");
    expect(() => services.projects.create({ name: "Lost", workspaceId: work.id, key: services.projects.list()[0]!.key! })).toThrow();
    expect(codeOf(() => services.projects.create({ name: "Lost", workspaceId: services.personal.ensure().workspaceId }))).toBe("invalid_argument");
    expect(readdirSync(managed)).toEqual(before);
  });

  it("tells names apart as people do, when a project is made and when one is renamed", () => {
    const { services, trip } = withTrip();
    const cafe = services.projects.create({ name: "Caf\u00e9  menu" });
    for (const name of ["Cafe\u0301 menu", "caf\u00e9 menu", "Caf\u00e9\u00a0menu", "Caf\u00e9 menu\u200b", "\ufeffCaf\u00e9 menu", "Caf\u00e9 me\u00adnu"]) {
      expect(errorOf(() => services.projects.create({ name })).message).toContain(`(${cafe.key})`);
      expect(codeOf(() => services.projects.update({ id: trip.id, name }))).toBe("conflict");
    }
    expect(services.projects.update({ id: cafe.id, name: "CAF\u00c9 menu" }).name).toBe("CAF\u00c9 menu");
  });

  it("has its board, artifacts and board file, and nothing that needs a repository", async () => {
    const { services, trip } = withTrip();
    const item = services.items.create({ projectId: trip.id, title: "Book the train", milestone: "June", refs: [{ type: "url", target: "https://example.com" }] });
    expect(services.items.get(`${trip.key}-1`).id).toBe(item.id);
    expect(services.artifacts.create({ projectId: trip.id, title: "Budget", content: "x" }).key).toBe(`${trip.key}-A1`);
    const file = services.export.project(trip.id);
    expect(services.import.project(trip.id, file)).toMatchObject({ created: [], updated: [] });
    // From a project that has one: its file refs are left out, and said so, and the rest is taken in.
    const others = file.replace(/^  - url .*$/m, "$&\n  - file `docs/plan.md#L3`");
    expect(others).not.toBe(file);
    const taken = services.import.project(trip.id, others.replace("Book the train", "Book two trains"));
    expect(taken.warnings).toEqual([expect.stringMatching(/^line \d+: Trip has no repository, so no file docs\/plan\.md#L3; ref skipped$/)]);
    expect(services.items.get(item.id)).toMatchObject({ title: "Book two trains", refs: [{ type: "url" }] });
    expect(services.export.workspace(trip.workspaceId)).toContain("No repository.");
    expect(services.export.workspace(trip.workspaceId)).not.toContain(trip.path);

    // Even with files that look like a project's in slate's folder.
    write(path.join(trip.path, "package.json"), "{}");
    write(path.join(trip.path, "a.ts"), "// TODO: not a repository\n");
    expect(services.architecture.list(trip.id)).toEqual([]);
    expect(services.architecture.watching()).toEqual([]);
    expect(services.architecture.status(trip.id)).toMatchObject({ supported: false, source: "none" });
    expect(services.architecture.request(trip.id)).toBe(false);
    expect(await services.todos.scan({ projectId: trip.id, add: true })).toEqual({ todos: [], files: 0, created: 0, truncated: false });
    expect(errorOf(() => services.refs.add({ itemId: item.id, type: "file", target: "a.ts" })).message).toMatch(/no repository/);
    for (const setting of [{ roadmapFile: "ROADMAP.md" }, { archAuto: true }, { gitTransitions: true }]) {
      expect(codeOf(() => services.projects.update({ id: trip.id, ...setting }))).toBe("invalid_argument");
    }
    expect(services.projects.update({ id: trip.id, artifactCdns: true, roadmapFile: null }).artifactCdns).toBe(true);
  });

  it("reads commits from its workspace's repositories, never from one its own folder happens to be in", async () => {
    // $SLATE_HOME in a home directory kept in git.
    const home = tempDir();
    initRepo(home);
    const { services, project } = setup({ projectsRoot: path.join(home, ".slate", "projects") });
    const trip = services.projects.create({ name: "Trip" });
    const item = services.items.create({ projectId: trip.id, title: "x" });
    commit(home, `dotfiles\n\nslate: ${item.key}`);
    expect(await services.items.commits(item.id)).toEqual([]);
    await expect(services.items.move({ id: item.id, status: "done", commit: "abcdef1" })).rejects.toThrow(/was not found/);
    initRepo(project.path);
    const sha = commit(project.path, `feat: x\n\nslate: ${item.key}`);
    expect((await services.items.commits(item.id)).map((c) => [c.sha, c.projectName])).toEqual([[sha, "app"]]);
    // And another project does not read it from there either.
    const own = services.items.create({ projectId: project.id, title: "y" });
    commit(home, `more\n\nslate: ${own.key}`);
    expect(await services.items.commits(own.id)).toEqual([]);
  });

  it("stays where it is when its workspace moves, and is no candidate of a scan", () => {
    const root = tempDir();
    const { services } = setup({ projectsRoot: path.join(root, "data", "projects") });
    const ws = services.workspaces.create({ name: "all", rootPath: root });
    const trip = services.projects.create({ name: "Trip", workspaceId: ws.id });
    gitRepo(mkdirs(root, "code"));
    gitRepo(trip.path);
    expect(services.workspaces.scan(ws.id).map((c) => c.name)).toEqual(["code"]);
    expect(codeOf(() => services.projects.create({ name: "sub", path: mkdirs(trip.path, "sub") }))).toBe("invalid_argument");
    services.workspaces.update({ id: ws.id, rootPath: tempDir() });
    expect(services.projects.get(trip.id).path).toBe(trip.path);
  });

  it("moves to a real repository with everything in it, and slate's empty folder goes", async () => {
    const { services, root, trip, events } = withTrip();
    const item = services.items.create({ projectId: trip.id, title: "Book", milestone: "June", details: "by train" });
    const note = services.artifacts.create({ projectId: trip.id, itemId: item.id, title: "Budget", content: "x" });
    const board = services.export.project(trip.id);
    const repo = gitRepo(mkdirs(root, "trip"));
    write(path.join(repo, "a.ts"), "// TODO: real\n");

    // A refused path changes nothing.
    expect(codeOf(() => services.projects.update({ id: trip.id, path: tempDir() }))).toBe("containment");
    expect(services.projects.get(trip.id)).toMatchObject({ noRepository: true, path: trip.path });
    expect(existsSync(trip.path)).toBe(true);

    events.length = 0;
    const moved = services.projects.update({ id: trip.id, path: repo, roadmapFile: "docs/ROADMAP.md" });
    expect(moved).toMatchObject({ id: trip.id, key: trip.key, noRepository: false, path: repo, roadmapFile: "docs/ROADMAP.md" });
    expect(moved).not.toHaveProperty("keptFolder");
    expect(events.map((e) => e.type)).toEqual(["project.updated"]);
    expect(existsSync(trip.path)).toBe(false);
    expect(services.export.project(trip.id)).toBe(board);
    expect(services.artifacts.get(note.key!)).toMatchObject({ id: note.id, item: { id: item.id }, content: "x" });
    expect(services.projects.resolve(repo).project?.id).toBe(trip.id);
    expect((await services.todos.scan({ projectId: trip.id })).todos).toHaveLength(1);
    services.refs.add({ itemId: item.id, type: "file", target: "a.ts" });
  });

  it("never deletes a file: a folder with something in it stays, and the answer says so", () => {
    const { services, root, workspace, trip } = withTrip();
    const kept = write(path.join(trip.path, "tickets.pdf"), "x");
    expect(services.projects.update({ id: trip.id, path: mkdirs(root, "trip") }).keptFolder).toBe(trip.path);
    expect(existsSync(kept)).toBe(true);
    // Said once, by the move.
    expect(services.projects.get(trip.id)).not.toHaveProperty("keptFolder");

    const full = services.projects.create({ name: "Full" });
    const empty = services.projects.create({ name: "Empty" });
    const file = write(path.join(full.path, "notes.md"), "x");
    expect(services.projects.remove(empty.id)).toBeNull();
    expect(existsSync(empty.path)).toBe(false);
    expect(services.projects.remove(full.id)).toBe(full.path);
    expect(existsSync(file)).toBe(true);

    // A project with a repository: its folder is the user's, empty or not.
    const plain = services.projects.create({ name: "plain", path: mkdirs(root, "plain") });
    expect(services.projects.remove(plain.id)).toBeNull();
    expect(existsSync(plain.path)).toBe(true);

    const a = services.projects.create({ name: "A" });
    const b = services.projects.create({ name: "B" });
    write(path.join(b.path, "x"), "x");
    expect(services.workspaces.remove(workspace.id)).toEqual([b.path]);
    expect(existsSync(a.path)).toBe(false);
  });
});
