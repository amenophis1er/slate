import { copyFileSync, readdirSync, utimesSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Store, createServices, loadMigrations } from "../src/index.js";
import { commit, initRepo } from "./git-helpers.js";
import { mkdirs, setup, tempDir, write } from "./helpers.js";

const MIGRATIONS = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "migrations");

describe("arch auto migration", () => {
  it("adds the flag, off, to projects created before it", () => {
    const home = tempDir();
    const before = tempDir();
    for (const f of readdirSync(MIGRATIONS).filter((f) => f < "0006")) copyFileSync(path.join(MIGRATIONS, f), path.join(before, f));
    const old = Store.open({ home, migrationsDir: before });
    const root = tempDir();
    createServices(old).workspaces.create({ name: "w", rootPath: root });
    const created = createServices(old).projects.create({ name: "app", path: mkdirs(root, "app") });
    expect(old.schemaVersion).toBe(5);
    old.close();

    const store = Store.open({ home });
    expect(store.schemaVersion).toBe(loadMigrations().at(-1)!.version);
    const project = createServices(store).projects.get(created.id);
    expect(project).toMatchObject({ archAuto: false, archRun: null });
    store.close();
  });
});

describe("arch auto record", () => {
  it("is due for the current HEAD once turned on, and not again until HEAD moves", async () => {
    const { services, project, events } = setup();
    initRepo(project.path);
    const first = commit(project.path, "one");
    expect(services.archAuto.enabled()).toEqual([]);
    expect(await services.archAuto.due(project.id)).toBeNull();

    services.projects.update({ id: project.id, archAuto: true });
    expect(services.archAuto.enabled()).toEqual([project.id]);
    expect(await services.archAuto.due(project.id)).toBe(first);
    events.length = 0;
    expect(services.archAuto.record(project.id, first, { state: "generated", reason: null }, null)).toBe(true);
    expect(events.map((e) => e.type)).toEqual(["project.updated"]);
    expect(services.projects.get(project.id).archRun).toMatchObject({ state: "generated", head: first, reason: null });
    expect(await services.archAuto.due(project.id)).toBeNull();

    const second = commit(project.path, "two");
    expect(await services.archAuto.due(project.id)).toBe(second);
  });

  it("drops a run that began before the flag was turned off, and starts the record over when turned on again", async () => {
    const { services, project } = setup();
    initRepo(project.path);
    const head = commit(project.path, "one");
    services.projects.update({ id: project.id, archAuto: true });
    services.archAuto.record(project.id, head, { state: "skipped", reason: "the architecture extractor needs TypeScript 7 or later" }, null);
    expect(services.projects.get(project.id).archRun).toMatchObject({ state: "skipped", reason: expect.stringContaining("TypeScript 7") });

    services.projects.update({ id: project.id, archAuto: false });
    expect(services.projects.get(project.id)).toMatchObject({ archAuto: false, archRun: null });
    expect(services.archAuto.record(project.id, head, { state: "generated", reason: null }, null)).toBe(false);
    expect(await services.archAuto.due(project.id)).toBeNull();

    services.projects.update({ id: project.id, archAuto: true });
    expect(await services.archAuto.due(project.id)).toBe(head);
  });

  it("is never due without a commit, or for an archived project", async () => {
    const { services, project } = setup();
    services.projects.update({ id: project.id, archAuto: true });
    expect(await services.archAuto.due(project.id)).toBeNull();
    initRepo(project.path);
    commit(project.path, "one");
    services.projects.archive({ id: project.id, archived: true });
    expect(services.archAuto.enabled()).toEqual([]);
    expect(await services.archAuto.due(project.id)).toBeNull();
  });
});

describe("architecture status", () => {
  it("says whether components.json was verified against the facts.json there now", () => {
    const { services, project } = setup();
    const dir = path.join(project.path, "docs", "architecture");
    expect(services.architecture.status(project.id)).toMatchObject({ components: "none" });
    write(path.join(dir, "facts.json"), JSON.stringify({ sources: { hash: "aaa" } }));
    expect(services.architecture.status(project.id)).toMatchObject({ components: "none" });
    write(path.join(dir, "components.json"), JSON.stringify({ schema: 1, facts: "aaa", components: [], edges: [] }));
    expect(services.architecture.status(project.id)).toMatchObject({ components: "current" });
    write(path.join(dir, "facts.json"), JSON.stringify({ sources: { hash: "bbb" } }));
    expect(services.architecture.status(project.id)).toMatchObject({ components: "behind" });

    // Without a stamp, an older components.json is behind.
    const unstamped = write(path.join(dir, "components.json"), JSON.stringify({ schema: 1, components: [], edges: [] }));
    utimesSync(unstamped, new Date(2020, 0, 1), new Date(2020, 0, 1));
    expect(services.architecture.status(project.id)).toMatchObject({ components: "behind" });
    utimesSync(unstamped, new Date(), new Date(Date.now() + 60_000));
    expect(services.architecture.status(project.id)).toMatchObject({ components: "current" });
  });
});
