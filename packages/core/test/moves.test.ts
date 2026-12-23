import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type ItemMove, Store, createServices, loadMigrations, movedBy } from "../src/index.js";
import { commit, initRepo } from "./git-helpers.js";
import { codeOf, mkdirs, setup, tempDir, write } from "./helpers.js";

const short = (moves: ItemMove[]) => moves.map((m) => `${m.from?.key ?? "-"} > ${m.to.key}`);
const count = (store: Store) => (store.db.prepare("SELECT count(*) AS n FROM item_moves").get() as { n: number }).n;

const list = [
  { key: "todo", label: "Todo", kind: "backlog" as const, isDefault: true },
  { key: "doing", label: "Doing", kind: "active" as const },
  { key: "shipped", label: "Shipped", kind: "done" as const },
];

describe("moves", () => {
  it("records the column an item starts in and each change of it, and no reordering", () => {
    let at = "2026-01-01T00:00:00.000Z";
    const { services, project, add } = setup({ now: () => at });
    const a = add("a");
    const [b] = services.items.createMany({ projectId: project.id, items: [{ title: "b", status: "planned" }] });
    at = "2026-01-02T00:00:00.000Z";
    services.items.move({ id: a.id, status: "in_motion" });
    services.items.move({ id: a.id, status: "in_motion" });
    add("c", { status: "in_motion" });
    services.items.move({ id: a.id, placement: { position: "bottom" } });
    services.items.move({ id: a.id, status: "in_motion", placement: { position: "top" } });
    services.items.update({ id: a.id, title: "A" });
    expect(services.moves.forItem(a.key!)).toEqual([
      { itemId: a.id, projectId: project.id, from: null, to: { key: "backlog", label: "Backlog", kind: "backlog" }, by: null, client: null, at: "2026-01-01T00:00:00.000Z" },
      {
        itemId: a.id,
        projectId: project.id,
        from: { key: "backlog", label: "Backlog", kind: "backlog" },
        to: { key: "in_motion", label: "In motion", kind: "active" },
        by: null,
        client: null,
        at: "2026-01-02T00:00:00.000Z",
      },
    ]);
    expect(short(services.moves.forItem(b!.id))).toEqual(["- > planned"]);
  });

  it("is written with the move or not at all", () => {
    const { store, services, add } = setup();
    const a = add("a");
    expect(() =>
      store.tx(() => {
        services.items.move({ id: a.id, status: "done" });
        throw new Error("no");
      }),
    ).toThrow("no");
    expect(codeOf(() => services.items.move({ id: a.id, status: "done", placement: { after: "nope" } }))).toBe("invalid_anchor");
    expect(short(services.moves.forItem(a.id))).toEqual(["- > backlog"]);
  });

  it("records one move when the sort key was taken and is computed again", () => {
    const keys = ["a0", "a0", "a0", "a1"];
    const { services, add } = setup({ generateKey: () => keys.shift()! });
    add("done already", { status: "done" });
    const b = add("b");
    services.items.move({ id: b.id, status: "done" });
    expect(keys).toEqual([]);
    expect(short(services.moves.forItem(b.id))).toEqual(["- > backlog", "backlog > done"]);
  });

  it("reads a project's moves in a time range, its own only", () => {
    let at = "2026-01-01T10:00:00.000Z";
    const { services, root, project, add } = setup({ now: () => at });
    const other = services.projects.create({ name: "other", path: mkdirs(root, "other") });
    const a = add("a");
    at = "2026-01-02T00:00:00.000Z";
    services.items.move({ id: a.id, status: "in_motion" });
    services.items.create({ projectId: other.id, title: "elsewhere" });
    at = "2026-01-03T00:00:00.000Z";
    services.items.move({ id: a.id, status: "done" });
    const read = (options?: { since?: string; until?: string }) => short(services.moves.forProject(project.id, options));
    expect(read()).toEqual(["- > backlog", "backlog > in_motion", "in_motion > done"]);
    expect(read({ since: "2026-01-02", until: "2026-01-03" })).toEqual(["backlog > in_motion"]);
    expect(read({ since: "2026-01-02T02:00:01+02:00" })).toEqual(["in_motion > done"]);
    expect(read({ until: "2026-01-02" })).toEqual(["- > backlog"]);
    expect(services.moves.forProject(project.key!)).toHaveLength(3);
    expect(codeOf(() => read({ since: "yesterday" }))).toBe("invalid_argument");
    expect(codeOf(() => read({ since: "9999-12-31T23:59:59-23:59" }))).toBe("invalid_argument");
    expect(codeOf(() => read({ since: "0000-01-01T00:00:00+23:59" }))).toBe("invalid_argument");
    expect(codeOf(() => services.moves.forProject("nope"))).toBe("not_found");
    expect(codeOf(() => services.moves.forItem("nope"))).toBe("not_found");
  });

  it("records items a remap moves, with the removed column's label and kind, and not a renamed column", () => {
    const { services, store, workspace, project, add } = setup();
    const scope = { type: "workspace" as const, id: workspace.id };
    const a = add("a", { status: "in_motion" });
    const b = add("b");
    store.db.prepare("DELETE FROM item_moves WHERE item_id = ?").run(a.id); // made before moves were recorded
    services.statuses.setForScope({ scope, statuses: list, remap: { backlog: "todo", in_motion: "doing" } });
    expect(services.moves.forItem(a.id)).toMatchObject([{ from: { key: "in_motion", label: "In motion", kind: "active" }, to: { key: "doing", label: "Doing", kind: "active" } }]);
    expect(short(services.moves.forItem(b.id))).toEqual(["- > backlog", "backlog > todo"]);

    // Another label, place or kind under the same key: the item is where it was, though it may now count as done.
    services.statuses.setForScope({ scope, statuses: [list[0]!, { ...list[1]!, label: "Built", kind: "done" }, list[2]!] });
    expect(services.items.get(a.id).completedAt).not.toBeNull();
    // Merging a column into one that stays, then the project's own columns giving way to the workspace's.
    services.statuses.setForScope({ scope: { type: "project", id: project.id }, statuses: [list[0]!, list[2]!], remap: { doing: "shipped" } });
    services.statuses.setForScope({ scope: { type: "project", id: project.id }, statuses: [], remap: {} });
    expect(services.moves.forItem(a.id).map((m) => `${m.from?.label} > ${m.to.label}`)).toEqual(["In motion > Doing", "Built > Shipped"]);
    expect(short(services.moves.forItem(b.id))).toHaveLength(2);
  });

  it("goes with its item, project or workspace", () => {
    const { store, services, root, workspace, project, add } = setup();
    const a = add("a");
    const b = add("b");
    services.items.move({ id: a.id, status: "done" });
    services.items.remove(a.id);
    expect(services.moves.forProject(project.id).map((m) => m.itemId)).toEqual([b.id]);
    services.projects.remove(project.id);
    expect(count(store)).toBe(0);
    const next = services.projects.create({ name: "next", path: mkdirs(root, "next") });
    services.items.create({ projectId: next.id, title: "c" });
    expect(count(store)).toBe(1);
    services.workspaces.remove(workspace.id);
    expect(count(store)).toBe(0);
  });

  it("follows an import: what it moves and makes, once, and nothing on a dry run", () => {
    const { services, store, project, add } = setup();
    const a = add("a");
    const b = add("b");
    const file = services.export.project(project.id);
    const ticked = file.replace(`- [ ] \`${a.id}\``, `- [x] \`${a.id}\``);
    expect(ticked).not.toBe(file);
    services.import.project(project.id, ticked, { dryRun: true });
    services.import.project(project.id, file);
    expect(count(store)).toBe(2);
    services.import.project(project.id, ticked);
    services.import.project(project.id, services.export.project(project.id));
    expect(short(services.moves.forItem(a.id))).toEqual(["- > backlog", "backlog > done"]);

    // Deleted and brought back from the file: its history went with it, and starts again, once.
    services.items.move({ id: b.id, status: "planned" });
    services.items.remove(b.id);
    services.import.project(project.id, file, { force: true });
    expect(services.items.get(b.id).title).toBe("b");
    expect(short(services.moves.forItem(b.id))).toEqual(["- > backlog"]);
  });

  it("says who moved the item only when told, and that git moves are slate's", async () => {
    const { services, project, add } = setup();
    const repo = services.projects.create({ name: "repo", path: mkdirs(project.path, "..", "repo") });
    await initRepo(repo.path);
    services.projects.update({ id: repo.id, gitTransitions: true });
    const g = services.items.create({ projectId: repo.id, title: "g" });
    await commit(repo.path, `work\n\nslate: ${g.key}`);
    expect(await movedBy("user", () => services.items.syncFromGit(repo.id))).toHaveLength(1);
    expect(services.moves.forItem(g.id).map((m) => m.by)).toEqual([null, "slate"]);

    const a = add("a");
    await movedBy("agent", async () => {
      await Promise.resolve();
      services.items.move({ id: a.id, status: "in_motion" });
    });
    movedBy("user", () => services.items.move({ id: a.id, status: "done" }));
    services.items.claim({ id: a.id, by: "/work/tree" });
    services.items.move({ id: a.id, status: "backlog" });
    expect(services.moves.forItem(a.id).map((m) => m.by)).toEqual([null, "agent", "user", null]);
  });

  it("keeps the order they were made in when the clock is set back", () => {
    let at = "2026-01-02T00:00:00.000Z";
    const { services, project, add } = setup({ now: () => at });
    const a = add("a");
    at = "2026-01-01T00:00:00.000Z";
    services.items.move({ id: a.id, status: "done" });
    expect(short(services.moves.forItem(a.id))).toEqual(["- > backlog", "backlog > done"]);
    expect(short(services.moves.forProject(project.id))).toEqual(["- > backlog", "backlog > done"]);
  });

  it("keeps a client's name printable and short", () => {
    const { services, add } = setup();
    const kept = (name: unknown) => movedBy("agent", () => services.moves.forItem(add("x").id)[0]!.client, name);
    expect(kept("claude-code")).toBe("claude-code");
    expect(kept("  a\n\tb\u0000\u001b[1m\u202e ")).toBe("a b[1m");
    expect(kept("é".repeat(300))).toBe("é".repeat(100));
    for (const none of [undefined, null, "", " \n", 7, { name: "x" }]) expect(kept(none)).toBeNull();
  });

  it("makes up nothing for items from before", () => {
    const home = tempDir();
    const migrations = tempDir();
    for (const m of loadMigrations().filter((m) => m.version < 18)) write(path.join(migrations, `${m.name}.sql`), m.sql);
    const old = Store.open({ home, migrationsDir: migrations });
    const root = tempDir();
    old.db.exec(`
      INSERT INTO workspaces (id, name, root_path, created_at, updated_at) VALUES ('w', 'w', '${root}', '2025', '2025');
      INSERT INTO statuses (id, scope_type, scope_id, key, label, position, kind, is_default) VALUES ('s1', 'workspace', 'w', 'todo', 'Todo', 0, 'backlog', 1), ('s2', 'workspace', 'w', 'done', 'Done', 1, 'done', 0);
      INSERT INTO projects (id, workspace_id, name, path, created_at, updated_at) VALUES ('p', 'w', 'p', '${root}/p', '2025', '2025');
      INSERT INTO items (id, project_id, title, status, sort_key, created_at, updated_at, completed_at, number) VALUES ('i', 'p', 'i', 'done', 'a0', '2025', '2025', '2025', 1);
    `);
    old.close();
    const store = Store.open({ home });
    const services = createServices(store);
    expect(services.moves.forItem("i")).toEqual([]);
    services.items.move({ id: "i", status: "todo" });
    expect(short(services.moves.forItem("i"))).toEqual(["done > todo"]);
    store.close();
  });

  it("has one place that writes an item's column and one that makes an item", () => {
    const packages = fileURLToPath(new URL("../../", import.meta.url));
    const writes = readdirSync(packages).flatMap((name) => {
      const src = path.join(packages, name, "src");
      let files: string[] = [];
      try {
        files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
      } catch {}
      return files.flatMap((f) => (readFileSync(path.join(src, f), "utf8").match(/UPDATE items SET [^`"]*\bstatus =|INTO items\b/g) ?? []).map((m) => `${name}/${f}: ${m}`));
    });
    // Another would leave moves out of the record: use putInColumn, or insert, in items.ts.
    expect(writes).toEqual(["core/services/items.ts: UPDATE items SET status =", "core/services/items.ts: INTO items"]);
  });
});
