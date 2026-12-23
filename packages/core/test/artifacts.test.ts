import { copyFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_ARTIFACT_BYTES, MAX_ARTIFACT_REVISIONS, MAX_SITE_REVISIONS, Store, createServices } from "../src/index.js";
import { codeOf, gitRepo, mkdirs, setup, tempDir } from "./helpers.js";

const MIGRATIONS = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "migrations");

describe("artifacts", () => {
  it("are made in a project, optionally on an item, and listed without their content", () => {
    const { services, project, add, events } = setup();
    const item = add("Write the plan");
    const made = services.artifacts.create({ projectId: project.id, itemId: item.key!, title: "Plan", content: "# Plan\n\nStep one." });
    expect(made).toMatchObject({ projectId: project.id, kind: "markdown", title: "Plan", content: "# Plan\n\nStep one.", revision: 1, author: "agent", size: 17 });
    expect(made.item).toEqual({ id: item.id, key: item.key, title: "Write the plan" });
    expect(events.map((e) => [e.type, e.id, e.revision])).toEqual([["item.created", item.id, 1], ["artifact.created", made.id, 1]]);
    events.length = 0;
    // Its key is the project's, -A and its number; it names the artifact wherever an id does, in any case.
    expect(made.key).toBe(`${project.key}-A1`);
    expect(services.artifacts.get(made.key!.toLowerCase()).id).toBe(made.id);
    expect(services.artifacts.update({ id: made.key!, title: "The plan" }).title).toBe("The plan");
    expect(services.artifacts.revisions(made.key!)).toHaveLength(2);
    services.artifacts.update({ id: made.id, title: "Plan" });

    const loose = services.artifacts.create({ projectId: project.id, title: "Notes", content: "x", author: "user" });
    expect(loose).toMatchObject({ item: null, author: "user", key: `${project.key}-A2` });
    // A number is not used again, and an item's key is not an artifact's.
    services.artifacts.remove(loose.key!);
    const next = services.artifacts.create({ projectId: project.id, title: "Notes", content: "x", author: "user" });
    expect(next.key).toBe(`${project.key}-A3`);
    expect(codeOf(() => services.artifacts.get(loose.key!))).toBe("not_found");
    expect(codeOf(() => services.artifacts.get(item.key!))).toBe("not_found");
    const all = services.artifacts.list({ projectId: project.id });
    expect(all.map((a) => a.title).sort()).toEqual(["Notes", "Plan"]);
    expect(all[0]).not.toHaveProperty("content");
    expect(services.artifacts.list({ projectId: project.id, itemId: item.id }).map((a) => a.id)).toEqual([made.id]);
    expect(codeOf(() => services.artifacts.get("nope"))).toBe("not_found");
    expect(codeOf(() => services.artifacts.create({ projectId: project.id, title: "Big", content: "é".repeat(MAX_ARTIFACT_BYTES / 2 + 1) }))).toBe("too_large");
    expect(codeOf(() => services.artifacts.create({ projectId: project.id, title: "x", content: "", kind: "pdf" as never }))).toBe("invalid_argument");
  });

  it("keep a revision for every change of title or content, by whole content or by exact edits", () => {
    const { services, project, events } = setup();
    const a = services.artifacts.create({ projectId: project.id, title: "Plan", content: "one\ntwo\ntwo and a half\nthree" });
    events.length = 0;

    const edited = services.artifacts.update({ id: a.id, edits: [{ old: "one", new: "ONE" }, { old: "three", new: "3" }], note: "Shout the first" });
    expect(edited).toMatchObject({ content: "ONE\ntwo\ntwo and a half\n3", revision: 2 });
    expect(events.map((e) => [e.type, e.revision])).toEqual([["artifact.updated", 2]]);
    // An edit must find its text exactly once; a failed write changes nothing.
    expect(codeOf(() => services.artifacts.update({ id: a.id, edits: [{ old: "ONE", new: "1" }, { old: "two", new: "2" }] }))).toBe("invalid_argument");
    expect(codeOf(() => services.artifacts.update({ id: a.id, edits: [{ old: "four", new: "4" }] }))).toBe("invalid_argument");
    expect(codeOf(() => services.artifacts.update({ id: a.id, content: "x", edits: [{ old: "ONE", new: "1" }] }))).toBe("invalid_argument");
    expect(services.artifacts.get(a.id)).toMatchObject({ content: "ONE\ntwo\ntwo and a half\n3", revision: 2 });

    // The same content again is no revision; a stale expectedRevision is a conflict that hands back the current artifact.
    expect(services.artifacts.update({ id: a.id, content: "ONE\ntwo\ntwo and a half\n3" }).revision).toBe(2);
    expect(codeOf(() => services.artifacts.update({ id: a.id, content: "late", expectedRevision: 1 }))).toBe("conflict");
    const renamed = services.artifacts.update({ id: a.id, title: "The plan", author: "user", expectedRevision: 2 });
    expect(renamed).toMatchObject({ title: "The plan", revision: 3, author: "user" });

    expect(services.artifacts.revisions(a.id)).toMatchObject([
      { revision: 3, title: "The plan", author: "user", note: null },
      { revision: 2, title: "Plan", author: "agent", note: "Shout the first" },
      { revision: 1, title: "Plan", author: "agent", note: null, size: 28 },
    ]);
    expect(services.artifacts.get(a.id, 1)).toMatchObject({ title: "Plan", content: "one\ntwo\ntwo and a half\nthree", revision: 1 });
    expect(codeOf(() => services.artifacts.get(a.id, 9))).toBe("not_found");

    const restored = services.artifacts.restore({ id: a.id, revision: 1 });
    expect(restored).toMatchObject({ title: "Plan", content: "one\ntwo\ntwo and a half\nthree", revision: 4, author: "user" });
    expect(services.artifacts.revisions(a.id)[0]).toMatchObject({ revision: 4, note: "Restored revision 1" });
  });

  it("move to another project with their revisions, taking its next key, and attach to an item there", () => {
    const { services, project, root, add, events } = setup();
    const here = add("Here");
    const a = services.artifacts.create({ projectId: project.id, itemId: here.id, title: "Kit", content: "one" });
    services.artifacts.update({ id: a.id, content: "two" });
    const other = services.projects.create({ name: "client", path: gitRepo(mkdirs(root, "client")) });
    services.artifacts.create({ projectId: other.id, title: "Already there", content: "x" });
    const there = services.items.create({ projectId: other.id, title: "Brand" });
    events.length = 0;
    const moved = services.artifacts.move({ id: a.key!, projectId: other.id, itemId: there.key! });
    expect(moved).toMatchObject({ id: a.id, projectId: other.id, key: `${other.key}-A2`, revision: 2, content: "two", item: { id: there.id } });
    expect(services.artifacts.get(moved.key!, 1).content).toBe("one");
    // Its old key still opens it, as it is now.
    expect(services.artifacts.get(a.key!)).toMatchObject({ id: a.id, key: moved.key });
    expect(services.artifacts.get(a.key!.toLowerCase(), 1).content).toBe("one");
    expect(services.artifacts.list({ projectId: project.id })).toEqual([]);
    expect(events.map((e) => [e.type, e.projectId])).toEqual([["artifact.deleted", project.id], ["artifact.created", other.id]]);
    // Its old item stays behind; an item of another project is refused; in its own project the item alone changes.
    expect(codeOf(() => services.artifacts.move({ id: moved.id, projectId: project.id, itemId: there.id }))).toBe("invalid_argument");
    expect(services.artifacts.move({ id: moved.id, projectId: other.id, itemId: null }).item).toBeNull();
    // Back home it takes a new number there too: numbers are not used again.
    expect(services.artifacts.move({ id: moved.id, projectId: project.id }).key).toBe(`${project.key}-A2`);
    // Every key it had still opens it, and none names a later artifact.
    for (const key of [a.key!, moved.key!]) expect(services.artifacts.get(key).id).toBe(a.id);
    expect(services.artifacts.create({ projectId: project.id, title: "Next", content: "n" }).key).toBe(`${project.key}-A3`);
    // Deleted, its old keys go with it.
    services.artifacts.remove(a.id);
    expect(codeOf(() => services.artifacts.get(a.key!))).toBe("not_found");
  });

  it("move between items of their project, outlive a deleted item, and go with their project", () => {
    const { services, project, root, add, events } = setup();
    const first = add("First");
    const second = add("Second");
    const a = services.artifacts.create({ projectId: project.id, itemId: first.id, title: "Plan", content: "x" });
    events.length = 0;
    // Attaching elsewhere is not a revision.
    expect(services.artifacts.update({ id: a.id, itemId: second.id })).toMatchObject({ revision: 1, item: { id: second.id } });
    expect(events.map((e) => e.type)).toEqual(["artifact.updated"]);
    expect(services.artifacts.update({ id: a.id, itemId: null }).item).toBeNull();

    const other = services.projects.create({ name: "lib", path: gitRepo(mkdirs(root, "lib")) });
    const foreign = services.items.create({ projectId: other.id, title: "Elsewhere" });
    expect(codeOf(() => services.artifacts.update({ id: a.id, itemId: foreign.id }))).toBe("invalid_argument");

    services.artifacts.update({ id: a.id, itemId: first.id });
    services.items.remove(first.id);
    expect(services.artifacts.get(a.id).item).toBeNull();

    events.length = 0;
    services.artifacts.remove(a.id);
    expect(events.map((e) => e.type)).toEqual(["artifact.deleted"]);
    expect(codeOf(() => services.artifacts.get(a.id))).toBe("not_found");

    const gone = services.artifacts.create({ projectId: other.id, title: "With lib", content: "x" });
    services.projects.remove(other.id);
    expect(codeOf(() => services.artifacts.get(gone.id))).toBe("not_found");
  });

  it("change kind with content written for it, each revision keeping its own", () => {
    const { services, project, add, events } = setup();
    const item = add("Plan");
    const other = add("Other");
    const a = services.artifacts.create({ projectId: project.id, itemId: item.id, title: "Plan", content: "# Plan" });
    services.refs.add({ itemId: other.id, type: "artifact", target: a.id });
    events.length = 0;

    const page = services.artifacts.update({ id: a.id, kind: "html", content: "<h1>Plan</h1>" });
    expect(page).toMatchObject({ id: a.id, key: a.key, kind: "html", content: "<h1>Plan</h1>", revision: 2, item: { id: item.id } });
    expect(page.referencedBy.map((i) => i.id)).toEqual([other.id]);
    expect(events.map((e) => [e.type, e.revision])).toEqual([["artifact.updated", 2]]);
    const back = services.artifacts.update({ id: a.id, kind: "markdown", content: "# Plan, again", note: "Easier to edit" });
    expect(back).toMatchObject({ kind: "markdown", key: a.key, revision: 3 });
    expect(services.artifacts.revisions(a.id)).toMatchObject([
      { revision: 3, kind: "markdown", note: "Easier to edit" },
      { revision: 2, kind: "html", note: "Changed from a document to a web page" },
      { revision: 1, kind: "markdown", note: null },
    ]);
    expect(services.artifacts.get(a.id, 2)).toMatchObject({ kind: "html", content: "<h1>Plan</h1>" });
    expect(services.artifacts.restore({ id: a.id, revision: 2 })).toMatchObject({ kind: "html", content: "<h1>Plan</h1>", revision: 4 });
    expect(services.artifacts.list({ projectId: project.id })[0]!.kind).toBe("html");

    // The same text as another kind is a revision too; the kind it has already is no change.
    expect(services.artifacts.update({ id: a.id, kind: "markdown", content: "<h1>Plan</h1>" })).toMatchObject({ kind: "markdown", revision: 5 });
    expect(services.artifacts.update({ id: a.id, kind: "markdown", edits: [{ old: "Plan", new: "The plan" }] })).toMatchObject({ revision: 6 });
    expect(services.artifacts.update({ id: a.id, kind: "markdown" }).revision).toBe(6);
  });

  it("refuse another kind without content, or with content that is not that kind's", () => {
    const { services, project } = setup();
    const a = services.artifacts.create({ projectId: project.id, title: "Plan", content: "# Plan" });
    expect(codeOf(() => services.artifacts.update({ id: a.id, kind: "html" }))).toBe("invalid_argument");
    expect(codeOf(() => services.artifacts.update({ id: a.id, kind: "html", edits: [{ old: "#", new: "x" }] }))).toBe("invalid_argument");
    expect(codeOf(() => services.artifacts.update({ id: a.id, kind: "sheet", ops: [{ op: "append", rows: [["x"]] }] }))).toBe("invalid_argument");
    for (const kind of ["sheet", "canvas", "design", "site"] as const) expect(codeOf(() => services.artifacts.update({ id: a.id, kind, content: "# Plan" }))).toBe("invalid_argument");
    expect(services.artifacts.get(a.id)).toMatchObject({ kind: "markdown", content: "# Plan", revision: 1 });

    const sheet = services.artifacts.update({ id: a.id, kind: "sheet", content: JSON.stringify({ columns: ["Name"], rows: [["Tea"]] }) });
    expect(sheet.kind).toBe("sheet");
    expect(services.artifacts.update({ id: a.id, ops: [{ op: "append", rows: [["Milk"]] }] }).content).toContain("Milk");
    expect(services.artifacts.restore({ id: a.id, revision: 1 })).toMatchObject({ kind: "markdown", content: "# Plan" });
  });

  it("refuse a write meant for another kind than they are by now", () => {
    const { services, project } = setup();
    const a = services.artifacts.create({ projectId: project.id, title: "Flow", kind: "canvas", content: '{"elements":[]}' });
    const drawn = '{"elements":[{"id":"a","type":"rectangle"}]}';
    expect(services.artifacts.update({ id: a.id, expectedKind: "canvas", content: drawn, burst: true })).toMatchObject({ kind: "canvas", revision: 2 });
    services.artifacts.update({ id: a.id, kind: "markdown", content: "# Flow" });
    expect(() => services.artifacts.update({ id: a.id, expectedKind: "canvas", content: drawn, burst: true })).toThrow(expect.objectContaining({ code: "conflict", data: { artifact: expect.objectContaining({ kind: "markdown", content: "# Flow", revision: 3 }) } }));
    expect(codeOf(() => services.artifacts.update({ id: a.id, expectedKind: "sheet", ops: [{ op: "append", rows: [["x"]] }] }))).toBe("conflict");
    expect(services.artifacts.get(a.id)).toMatchObject({ kind: "markdown", content: "# Flow", revision: 3 });
  });

  it("keep what they were before a change of kind made in a run of saves, or into a site", () => {
    const { services, project } = setup();
    const a = services.artifacts.create({ projectId: project.id, title: "Plan", content: "0", author: "user" });
    for (let i = 1; i <= 20; i++) services.artifacts.update({ id: a.id, content: String(i), author: "user" });
    services.artifacts.update({ id: a.id, kind: "html", content: "<p>21</p>", author: "user", burst: true });
    expect(services.artifacts.get(a.id, 21)).toMatchObject({ kind: "markdown", content: "20" });
    for (let i = 0; i < MAX_SITE_REVISIONS + 3; i++) {
      services.artifacts.update({ id: a.id, kind: "site", content: JSON.stringify({ files: { "index.html": `<p>${i}</p>` } }), note: `site ${i}` });
    }
    const kinds = services.artifacts.revisions(a.id).map((r) => r.kind);
    expect(kinds.filter((k) => k === "site")).toHaveLength(MAX_SITE_REVISIONS);
    expect(kinds.filter((k) => k === "markdown")).toHaveLength(21);
    // Only a site kept makes room among the sites.
    services.artifacts.update({ id: a.id, kind: "markdown", content: "after" });
    expect(services.artifacts.revisions(a.id).filter((r) => r.kind === "site")).toHaveLength(MAX_SITE_REVISIONS);
  });

  it("have no focused frame once they are no longer a design", () => {
    const { services, project } = setup();
    const a = services.artifacts.create({ projectId: project.id, kind: "design", title: "Logo", content: JSON.stringify({ frames: [{ name: "Seal", content: "<svg viewBox='0 0 9 9'></svg>" }] }) });
    services.artifacts.setFocus(a.id, "seal");
    expect(services.artifacts.focused()?.frame.id).toBe("seal");
    services.artifacts.update({ id: a.id, kind: "markdown", content: "# Logo" });
    expect(services.artifacts.focused()).toBeNull();
  });

  it("get their revisions' kinds when a store from before is opened, losing nothing", () => {
    const home = tempDir();
    const before = tempDir();
    for (const f of readdirSync(MIGRATIONS).filter((f) => f < "0013")) copyFileSync(path.join(MIGRATIONS, f), path.join(before, f));
    const old = Store.open({ home, migrationsDir: before });
    const root = tempDir();
    createServices(old).workspaces.create({ name: "w", rootPath: root });
    const project = createServices(old).projects.create({ name: "app", path: mkdirs(root, "app") });
    // Rows as that store holds them (the services now expect the column).
    const now = "2026-01-01T00:00:00.000Z";
    const contents = { markdown: "# Plan", html: "<h1>Plan</h1>", sheet: '{"columns":["Name"],"rows":[]}' };
    Object.entries(contents).forEach(([kind, content], i) => {
      old.db
        .prepare("INSERT INTO artifacts (id, number, project_id, kind, title, content, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 2, ?, ?)")
        .run(kind, i + 1, project.id, kind, kind, content, now, now);
      for (const revision of [1, 2]) {
        old.db
          .prepare("INSERT INTO artifact_revisions (artifact_id, revision, title, content, author, note, created_at) VALUES (?, ?, ?, ?, 'user', 'kept', ?)")
          .run(kind, revision, kind, content, now);
      }
    });
    // A revision left without its artifact does not stop the store from opening.
    old.db.exec("PRAGMA foreign_keys = OFF");
    old.db.prepare("INSERT INTO artifact_revisions (artifact_id, revision, title, content, author, created_at) VALUES ('gone', 1, 't', 'c', 'user', ?)").run(now);
    old.db.exec("PRAGMA foreign_keys = ON");
    expect(old.schemaVersion).toBe(12);
    old.close();

    const store = Store.open({ home });
    const { artifacts } = createServices(store);
    for (const [kind, content] of Object.entries(contents)) {
      expect(artifacts.revisions(kind)).toMatchObject([2, 1].map((revision) => ({ revision, kind, title: kind, author: "user", note: "kept", createdAt: now })));
      expect(artifacts.get(kind, 1)).toMatchObject({ kind, content });
    }
    expect(artifacts.update({ id: "markdown", kind: "html", content: "<h1>Plan</h1>" })).toMatchObject({ kind: "html", revision: 3 });
    expect(artifacts.restore({ id: "markdown", revision: 1 })).toMatchObject({ kind: "markdown", content: "# Plan" });
    expect(store.db.prepare("SELECT kind FROM artifact_revisions WHERE artifact_id = 'gone'").get()).toEqual({ kind: "markdown" });
    store.close();
  });

  it("counts the revisions it keeps, not their numbers, which the steps of a run take too", () => {
    const { services, project } = setup();
    const a = services.artifacts.create({ projectId: project.id, title: "Page", kind: "html", content: "<p>0</p>" });
    services.artifacts.update({ id: a.id, content: "<p>agent</p>", author: "agent" });
    for (let i = 1; i <= MAX_ARTIFACT_REVISIONS + 10; i++) services.artifacts.update({ id: a.id, content: `<p>${i}</p>`, author: "user", burst: true });
    expect(services.artifacts.revisions(a.id).map((r) => r.revision)).toEqual([MAX_ARTIFACT_REVISIONS + 12, 2, 1]);
  });

  it("keeps a step of a run as one with the revision it goes on with only, not with another of the same author", () => {
    const { services, project } = setup();
    const { artifacts } = services;
    const write = (id: string, content: string, burst: boolean | number) => artifacts.update({ id, content, author: "user", burst }).revision;
    const a = artifacts.create({ projectId: project.id, title: "Page", kind: "html", content: "0" });
    const mine = write(a.id, "mine", false);
    const next = write(a.id, "mine 2", mine);
    write(a.id, "other tab", false);
    write(a.id, "mine 3", next);
    expect(artifacts.revisions(a.id).map((r) => artifacts.get(a.id, r.revision).content)).toEqual(["mine 3", "other tab", "mine 2", "0"]);

    const s = artifacts.create({ projectId: project.id, title: "Sheet", kind: "sheet", content: JSON.stringify({ columns: ["Name"], rows: [["a"]] }) });
    const set = (value: string, burst?: boolean | number) => artifacts.update({ id: s.id, ops: [{ op: "set", row: 1, column: 1, value }], author: "user", ...(burst === undefined ? {} : { burst }) }).revision;
    set("b");
    set("c", set("other tab") - 1);
    set("d");
    expect(artifacts.revisions(s.id).map((r) => r.revision)).toEqual([5, 3, 1]);
  });

  it("keep only the last revisions", () => {
    const { services, project } = setup();
    const a = services.artifacts.create({ projectId: project.id, title: "Log", content: "0" });
    for (let i = 1; i <= MAX_ARTIFACT_REVISIONS + 5; i++) services.artifacts.update({ id: a.id, content: String(i) });
    const kept = services.artifacts.revisions(a.id);
    expect(kept).toHaveLength(MAX_ARTIFACT_REVISIONS);
    expect(kept[0]!.revision).toBe(MAX_ARTIFACT_REVISIONS + 6);
    expect(kept.at(-1)!.revision).toBe(7);
  });
});

describe("a project's artifact CDNs", () => {
  it("are off until turned on", () => {
    const { services, project } = setup();
    expect(project.artifactCdns).toBe(false);
    expect(services.projects.update({ id: project.id, artifactCdns: true }).artifactCdns).toBe(true);
    expect(services.projects.update({ id: project.id, artifactCdns: false }).artifactCdns).toBe(false);
  });
});
