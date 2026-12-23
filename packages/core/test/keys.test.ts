import { copyFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Store, clearGitCache, createServices, loadMigrations, suggestKey } from "../src/index.js";
import { commit, initRepo } from "./git-helpers.js";
import { codeOf, mkdirs, setup, tempDir } from "./helpers.js";

beforeEach(() => clearGitCache());

describe("suggestKey", () => {
  it("takes the first letter and the consonants after it, or the initials of several words", () => {
    const free = () => false;
    expect(suggestKey("slate", free)).toBe("SLT");
    expect(suggestKey("widget", free)).toBe("WDG");
    expect(suggestKey("Hub", free)).toBe("HB");
    expect(suggestKey("moss", free)).toBe("MS");
    expect(suggestKey("widget-plugins-private", free)).toBe("WPP");
    expect(suggestKey("withAcmeGithub", free)).toBe("WAG");
    expect(suggestKey("web", free)).toBe("WB");
    expect(suggestKey("42", free)).toMatch(/^[A-Z]{2,5}$/);
  });

  it("grows or changes the last letter when the key is taken", () => {
    const taken = new Set(["SLT"]);
    expect(suggestKey("slate", (k) => taken.has(k))).toBe("SLTS");
    taken.add("SLTS");
    taken.add("SLTSL");
    expect(suggestKey("slate", (k) => taken.has(k))).toMatch(/^SL[A-Z]$/);
  });
});

describe("item keys", () => {
  it("gives projects a key and items increasing numbers that are never reused", () => {
    const { services, project, add } = setup();
    const key = services.projects.get(project.id).key!;
    expect(key).toMatch(/^[A-Z]{2,5}$/);
    const a = add("a");
    const b = add("b");
    expect([a.key, b.key]).toEqual([`${key}-1`, `${key}-2`]);
    services.items.remove(b.id);
    expect(add("c").key).toBe(`${key}-3`);
    expect(services.items.board({ projectId: project.id }).columns[0]!.items.map((i) => i.key)).toEqual([`${key}-1`, `${key}-3`]);
  });

  it("finds an item by id, by key in any case, through old keys, and by number in a project", () => {
    const { services, project, add } = setup();
    const item = add("find me");
    services.projects.update({ id: project.id, key: "abc" });
    expect(services.projects.get(project.id).key).toBe("ABC");
    expect(services.items.get("ABC-1").id).toBe(item.id);
    expect(services.items.get("abc-1").key).toBe("ABC-1");
    expect(services.items.get(item.id).key).toBe("ABC-1");
    services.projects.update({ id: project.id, key: "XYZ" });
    expect(services.items.get("ABC-1").id).toBe(item.id);
    expect(services.items.get("XYZ-1").key).toBe("XYZ-1");
    expect(codeOf(() => services.items.get("XYZ-9"))).toBe("not_found");
    expect(services.items.list({ q: "xyz-1" }).map((i) => i.id)).toEqual([item.id]);
    expect(services.items.list({ q: "1", projectId: project.id }).map((i) => i.id)).toEqual([item.id]);
  });

  it("accepts keys wherever an item id goes: update, move, anchors, links, refs, blockers", () => {
    const { services, project, add } = setup();
    const a = add("a");
    const b = add("b");
    const key = services.projects.get(project.id).key!;
    expect(services.items.update({ id: `${key}-1`, title: "renamed" }).title).toBe("renamed");
    services.items.move({ id: `${key}-2`, placement: { before: `${key}-1` } });
    expect(services.items.board({ projectId: project.id }).columns[0]!.items.map((i) => i.id)).toEqual([b.id, a.id]);
    services.links.add({ fromId: `${key}-1`, toId: `${key}-2`, kind: "blocks" });
    expect(services.items.get(b.id).blocked).toBe(true);
    services.refs.add({ itemId: `${key}-2`, type: "url", target: "https://example.com" });
    expect(services.items.get(b.id).refs).toHaveLength(1);
    const c = add("c", { blockedBy: [`${key}-2`] });
    expect(services.items.get(c.id).links.blockedBy.map((l) => l.id)).toEqual([b.id]);
    services.items.remove(`${key}-3`);
    expect(codeOf(() => services.items.get(c.id))).toBe("not_found");
  });

  it("places a new item after or before one named by key or number, one or many at a time", () => {
    const { services, workspace, project, root, add } = setup();
    const key = services.projects.get(project.id).key!;
    const titles = () => services.items.board({ projectId: project.id }).columns[0]!.items.map((i) => i.title);
    add("a");
    add("b");
    add("c", { placement: { after: `${key}-1` } });
    add("d", { placement: { before: key.toLowerCase() + "-1" } });
    add("e", { placement: { after: "4" } });
    expect(titles()).toEqual(["d", "e", "a", "c", "b"]);
    // An item of the list can stand next to one created just before it.
    services.items.createMany({
      projectId: project.id,
      items: [
        { title: "f", placement: { before: `${key}-2` } },
        { title: "g", placement: { after: `${key}-6` } },
      ],
    });
    expect(titles()).toEqual(["d", "e", "a", "c", "f", "g", "b"]);
    services.items.move({ id: `${key}-2`, placement: { before: "1" } });
    expect(titles()).toEqual(["d", "e", "b", "a", "c", "f", "g"]);

    const other = services.projects.create({ workspaceId: workspace.id, name: "other", path: mkdirs(root, "other"), key: "OTH" });
    services.items.create({ projectId: other.id, title: "elsewhere" });
    expect(codeOf(() => add("x", { placement: { after: "OTH-1" } }))).toBe("invalid_anchor");
    expect(codeOf(() => add("x", { placement: { after: `${key}-99` } }))).toBe("invalid_anchor");
    expect(codeOf(() => add("x", { status: "planned", placement: { after: `${key}-1` } }))).toBe("invalid_anchor");
  });

  it("refuses a key another project has or had, and malformed keys", () => {
    const { services, workspace, project, root } = setup();
    const other = services.projects.create({ workspaceId: workspace.id, name: "other", path: mkdirs(root, "other"), key: "OTH" });
    expect(other.key).toBe("OTH");
    expect(codeOf(() => services.projects.update({ id: project.id, key: "OTH" }))).toBe("conflict");
    services.projects.update({ id: other.id, key: "NEW" });
    expect(codeOf(() => services.projects.update({ id: project.id, key: "OTH" }))).toBe("conflict");
    expect(codeOf(() => services.projects.update({ id: project.id, key: "TOOLONG" }))).toBe("invalid_argument");
    expect(codeOf(() => services.projects.update({ id: project.id, key: "A1" }))).toBe("invalid_argument");
  });

  it("discovers commits that name the item by key, in any case, but not a longer number", async () => {
    const { services, project, add } = setup();
    initRepo(project.path);
    const item = add("x");
    const key = item.key!;
    const c1 = commit(project.path, `feat: by key\n\nslate: ${key}`);
    const c2 = commit(project.path, `fix: lower case ${key.toLowerCase()}`);
    commit(project.path, `chore: ${key}0 is another item`);
    const c4 = commit(project.path, `chore: by id ${item.id}`);
    expect((await services.items.commits(key)).map((c) => c.sha)).toEqual([c4, c2, c1]);
    expect((await services.items.projectCommits(project.id)).items[item.id]?.count).toBe(3);
  });
});

describe("keys migration", () => {
  it("numbers existing items in creation order and gives existing projects keys", () => {
    const home = tempDir();
    const first = tempDir();
    copyFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "..", "migrations", "0001_init.sql"), path.join(first, "0001_init.sql"));
    const old = Store.open({ home, migrationsDir: first });
    // Rows as a 0001 store holds them (services now expect the keys schema).
    const now = "2026-01-01T00:00:00.000Z";
    const root = tempDir();
    old.db.prepare("INSERT INTO workspaces (id, name, root_path, created_at, updated_at) VALUES ('w', 'w', ?, ?, ?)").run(root, now, now);
    old.db
      .prepare("INSERT INTO projects (id, workspace_id, name, path, created_at, updated_at) VALUES ('p', 'w', 'slate', ?, ?, ?)")
      .run(path.join(root, "slate"), now, now);
    const project = { id: "p" };
    const ids = ["late", "early", "middle"];
    const times = ["2026-03-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z", "2026-02-01T00:00:00.000Z"];
    ids.forEach((id, i) =>
      old.db
        .prepare("INSERT INTO items (id, project_id, title, status, sort_key, created_at, updated_at) VALUES (?, ?, ?, 'backlog', ?, ?, ?)")
        .run(id, project.id, id, `a${i}`, times[i]!, times[i]!),
    );
    old.close();

    const store = Store.open({ home });
    expect(store.schemaVersion).toBe(loadMigrations().at(-1)!.version);
    const upgraded = createServices(store);
    expect(upgraded.projects.get(project.id).key).toBe("SLT");
    expect(["early", "middle", "late"].map((id) => upgraded.items.get(id).key)).toEqual(["SLT-1", "SLT-2", "SLT-3"]);
    expect(store.db.prepare("SELECT next_number FROM projects WHERE id = ?").get(project.id)).toEqual({ next_number: 4 });
    store.close();
  });
});

describe("current item from the branch", () => {
  it("resolve names the branch and the item a slate/<key>-… branch points at, worktrees included", async () => {
    const { services, project, add } = setup();
    initRepo(project.path);
    const item = add("Ship the importer");
    commit(project.path, "init");
    const { sh } = await import("./git-helpers.js");
    expect(services.projects.resolve(project.path)).toMatchObject({ branch: expect.any(String), item: null });
    sh(project.path, "checkout", "-q", "-b", `slate/${item.key}-ship-the-importer`);
    expect(services.projects.resolve(project.path)).toMatchObject({ branch: `slate/${item.key}-ship-the-importer`, item: { id: item.id, key: item.key } });
    sh(project.path, "checkout", "-q", "-b", `slate/${item.key!.toLowerCase()}`);
    expect(services.projects.resolve(project.path).item?.id).toBe(item.id);
    sh(project.path, "checkout", "-q", "-b", "slate/ZZ-9-unknown");
    expect(services.projects.resolve(project.path).item).toBeNull();

    const tree = path.join(tempDir(), "wt");
    sh(project.path, "worktree", "add", "-q", "-b", `slate/${item.key}-in-a-worktree`, tree);
    expect(services.projects.resolve(tree)).toMatchObject({ project: { id: project.id }, branch: `slate/${item.key}-in-a-worktree`, item: { id: item.id } });
  });
});
