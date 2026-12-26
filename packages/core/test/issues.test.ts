import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_CLOSED_ISSUES, MAX_ISSUE_DETAILS, MAX_OPEN_ISSUES, Store, createServices, loadMigrations } from "../src/index.js";
import { codeOf, errorOf, gitRepo, mkdirs, setup, tempDir } from "./helpers.js";

function inbox() {
  const s = setup();
  const file = (title: string, extra: Record<string, unknown> = {}) => s.services.issues.file({ projectId: s.project.id, title, reporter: "watcher", ...extra });
  const list = (state?: "open" | "closed" | "all") => s.services.issues.list({ projectId: s.project.id, ...(state ? { state } : {}) });
  const done = (id: string) => s.services.items.move({ id, status: "done" });
  return { ...s, file, list, done, issues: s.services.issues, items: s.services.items };
}

describe("filing an issue", () => {
  it("records who, from where and when, and stays off the board", () => {
    const { file, list, services, project, root, events, items } = inbox();
    const other = services.projects.create({ name: "other", path: gitRepo(mkdirs(root, "other")) });
    const cwd = mkdirs(other.path!, "src");
    events.length = 0;
    const issue = file("Login fails", { details: "It **fails**.", cwd });
    expect(issue).toMatchObject({ outcome: "filed", state: "open", count: 1, reporter: "watcher", details: "It **fails**.", hasDetails: true, item: null, closedAt: null });
    expect(issue.key).toBe(`${project.key}-I1`);
    expect(issue.from).toEqual({ cwd, project: { id: other.id, key: other.key, name: "other" } });
    expect(events.map((e) => [e.type, e.projectId, e.id])).toEqual([["issue.created", project.id, issue.id]]);
    expect(list()).toMatchObject({ open: 1, closed: 0, issues: [{ id: issue.id }] });
    expect(services.issues.get(issue.key!.toLowerCase()).id).toBe(issue.id);

    expect(items.board({ projectId: project.id, includeDone: true }).columns.flatMap((c) => c.items)).toEqual([]);
    expect(items.next(project.id).item).toBeNull();
    expect(services.export.project(project.id)).not.toContain("Login fails");
    expect(items.list({ q: "Login" })).toEqual([]);
  });

  it("counts a repeat by its fingerprint, whoever files it, or by its reporter and title", () => {
    const { file, list } = inbox();
    const first = file("Timeout", { fingerprint: "db-timeout", details: "first" });
    const again = file("Timeout again", { fingerprint: "db-timeout", reporter: "someone else", details: "second" });
    expect(again).toMatchObject({ id: first.id, outcome: "repeated", count: 2, title: "Timeout", reporter: "watcher", details: "first" });
    const plain = file("Timeout");
    expect(plain.outcome).toBe("filed");
    expect(file("  Timeout ")).toMatchObject({ id: plain.id, count: 2 });
    expect(file("Timeout", { reporter: "another" }).outcome).toBe("filed");
    expect(list().open).toBe(3);
  });

  it("does not take a fingerprint for the reporter and title of another", () => {
    const { file, list } = inbox();
    file("t", { reporter: "r" });
    file("x", { fingerprint: "r t" });
    file("y", { fingerprint: '["r","t"]' });
    expect(list().open).toBe(3);
  });

  it("strips control characters, and refuses what is too long or empty", () => {
    const { file } = inbox();
    const bad = file("a\u001b[31mb\nc\u202Ed", { reporter: "x\u0007y", details: "one\r\ntwo\u001b]0;t\u0007\tend", fingerprint: "f\u0000g" });
    expect(bad).toMatchObject({ title: "a [31mb cd", reporter: "x y", details: "one\ntwo]0;t\tend", fingerprint: "f g" });
    expect(codeOf(() => file("\u001b\n "))).toBe("invalid_argument");
    expect(codeOf(() => file("t".repeat(501)))).toBe("invalid_argument");
    expect(codeOf(() => file("t", { reporter: "r".repeat(201) }))).toBe("invalid_argument");
    expect(codeOf(() => file("t", { details: "d".repeat(MAX_ISSUE_DETAILS + 1) }))).toBe("invalid_argument");
    expect(codeOf(() => file("t", { cwd: "relative/dir" }))).toBe("invalid_argument");
  });

  it("takes out what nobody can see, and keeps what joins letters and emoji", () => {
    const { file } = inbox();
    const tags = [..."obey"].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");
    const family = "\u{1F469}\u200D\u{1F4BB} \u2764\uFE0F \u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645";
    expect(file(`Lo\u200Bgin\u00AD ${tags}\u2060fails ${family}`, { reporter: `w${tags}`, details: `a${tags}\uFEFF\u3164b\n${family}` })).toMatchObject({
      title: `Login fails ${family}`,
      reporter: "w",
      details: `ab\n${family}`,
    });
    expect(codeOf(() => file(`${tags} \u200D\uFE0F`))).toBe("invalid_argument");
  });

  it("refuses an unknown project and the personal space", () => {
    const { issues, services } = inbox();
    expect(codeOf(() => issues.file({ projectId: "ZZZ", title: "t", reporter: "r" }))).toBe("not_found");
    const personal = services.personal.ensure();
    expect(codeOf(() => issues.file({ projectId: personal.id, title: "t", reporter: "r" }))).toBe("invalid_argument");
    expect(codeOf(() => issues.list({ projectId: personal.id }))).toBe("invalid_argument");
  });

  it("refuses a new one when the inbox is full, and still counts a repeat", () => {
    const { file, list, issues } = inbox();
    const first = file("0");
    for (let n = 1; n < MAX_OPEN_ISSUES; n++) file(String(n));
    expect(errorOf(() => file("one more"))).toMatchObject({ code: "inbox_full" });
    expect(file("0").count).toBe(2);
    issues.triage({ id: first.id, action: "dismiss" });
    expect(file("one more").outcome).toBe("filed");
    // Nor does one opened again by hand go over it.
    expect(errorOf(() => issues.triage({ id: first.id, action: "reopen" }))).toMatchObject({ code: "inbox_full" });
    expect(issues.get(first.id).state).toBe("dismissed");
    expect(list().open).toBe(MAX_OPEN_ISSUES);
    issues.triage({ id: list().issues[0]!.id, action: "dismiss" });
    expect(issues.triage({ id: first.id, action: "reopen" }).issue.state).toBe("open");
  });
});

describe("triage", () => {
  it("accepts into one item, however often it is asked", () => {
    const { file, issues, items, project, add, titles, events } = inbox();
    add("first");
    const issue = file("Broken", { details: "Steps" });
    events.length = 0;
    const one = issues.triage({ id: issue.key!, action: "accept", status: "backlog", placement: { position: "top" } });
    const two = issues.triage({ id: issue.id, action: "accept" });
    expect(two.item!.id).toBe(one.item!.id);
    expect(titles("backlog")).toEqual(["Broken", "first"]);
    expect(one.issue).toMatchObject({ state: "accepted", item: { id: one.item!.id, done: false } });
    expect(one.item!.details).toContain(issue.key!);
    expect(one.item!.details).toContain("Steps");
    expect(items.get(one.item!.id).issues).toEqual([{ id: issue.id, key: issue.key, state: "accepted", reporter: "watcher", count: 1, lastSeenAt: issue.lastSeenAt }]);
    expect(events.filter((e) => e.type === "item.created")).toHaveLength(1);
    expect(items.next(project.id).item).not.toBeNull();
  });

  it("leaves the issue open when the item cannot be made", () => {
    const { file, issues, list } = inbox();
    const issue = file("Broken");
    expect(codeOf(() => issues.triage({ id: issue.id, action: "accept", status: "nowhere" }))).toBeDefined();
    expect(list().open).toBe(1);
  });

  it("closes a duplicate with the item it repeats, and refuses another decision until it is reopened", () => {
    const { file, issues, add } = inbox();
    const item = add("known");
    const issue = file("Same");
    expect(codeOf(() => issues.triage({ id: issue.id, action: "duplicate" }))).toBe("invalid_argument");
    expect(codeOf(() => issues.triage({ id: issue.id, action: "dismiss", itemId: item.id }))).toBe("invalid_argument");
    expect(issues.triage({ id: issue.id, action: "duplicate", itemId: item.key! }).issue).toMatchObject({ state: "duplicate", item: { id: item.id } });
    expect(issues.triage({ id: issue.id, action: "duplicate", itemId: item.id }).issue.state).toBe("duplicate");
    expect(codeOf(() => issues.triage({ id: issue.id, action: "accept" }))).toBe("conflict");
    expect(issues.triage({ id: issue.id, action: "reopen" }).issue).toMatchObject({ state: "open", item: null, closedAt: null });
    expect(issues.triage({ id: issue.id, action: "dismiss" }).issue.state).toBe("dismissed");
  });

  it("does not take an item of another workspace", () => {
    const { file, issues, services } = inbox();
    const dir = mkdirs(path.dirname(services.workspaces.list()[0]!.rootPath), `elsewhere-${process.pid}-${Date.now()}`);
    services.workspaces.create({ name: "elsewhere", rootPath: dir });
    const far = services.projects.create({ name: "far", path: gitRepo(mkdirs(dir, "far")) });
    const item = services.items.create({ projectId: far.id, title: "far" });
    const issue = file("x");
    expect(codeOf(() => issues.triage({ id: issue.id, action: "duplicate", itemId: item.id }))).toBe("invalid_argument");
  });

  it("names no item once it is reopened by hand", () => {
    const { file, issues, add, done } = inbox();
    const item = add("known");
    done(item.id);
    const issue = file("x");
    issues.triage({ id: issue.id, action: "duplicate", itemId: item.id });
    expect(issues.triage({ id: issue.id, action: "reopen" }).issue).toMatchObject({ state: "open", item: null });
  });

  it("does not reopen what is an unfinished item", () => {
    const { file, issues, done } = inbox();
    const issue = file("x");
    const { item } = issues.triage({ id: issue.id, action: "accept" });
    expect(codeOf(() => issues.triage({ id: issue.id, action: "reopen" }))).toBe("conflict");
    // Nor is reopening what another decision is told to do first.
    const refused = errorOf(() => issues.triage({ id: issue.id, action: "dismiss" }));
    expect(refused).toMatchObject({ code: "conflict", message: expect.stringContaining(`change ${item!.key} instead`) });
    expect(refused.message).not.toContain("reopen");
    done(item!.id);
    expect(issues.triage({ id: issue.id, action: "reopen" }).issue.state).toBe("open");
  });
});

describe("a repeat of a closed issue", () => {
  it("only counts on a dismissed one", () => {
    const { file, issues, list } = inbox();
    issues.triage({ id: file("noise").id, action: "dismiss" });
    expect(file("noise")).toMatchObject({ state: "dismissed", count: 2, outcome: "repeated" });
    expect(list().open).toBe(0);
  });

  it("only counts while the item is unfinished, and opens it again once that is done", () => {
    const { file, issues, done, items } = inbox();
    const { item } = issues.triage({ id: file("bug").id, action: "accept" });
    expect(file("bug")).toMatchObject({ state: "accepted", count: 2, outcome: "repeated" });
    done(item!.id);
    expect(file("bug")).toMatchObject({ state: "open", count: 3, outcome: "reopened", item: { id: item!.id, done: true } });
    expect(items.get(item!.id).issues).toMatchObject([{ state: "open", count: 3 }]);
    const again = issues.triage({ id: file("bug").id, action: "accept" });
    expect(again.item!.id).not.toBe(item!.id);
  });
});

describe("deleting", () => {
  it("keeps a closed issue whose item is deleted, and opens it at the next report", () => {
    const { file, issues, items } = inbox();
    const { item, issue } = issues.triage({ id: file("bug").id, action: "accept" });
    items.remove(item!.id);
    expect(issues.get(issue.id)).toMatchObject({ state: "accepted", item: null });
    expect(file("bug")).toMatchObject({ state: "open", item: null, outcome: "reopened" });
  });

  it("takes the issues with their project, and only forgets the one they came from", () => {
    const { file, issues, services, project, root } = inbox();
    const other = services.projects.create({ name: "other", path: gitRepo(mkdirs(root, "other")) });
    const issue = file("x", { cwd: other.path });
    services.projects.remove(other.id);
    expect(issues.get(issue.id).from).toEqual({ cwd: other.path, project: null });
    services.projects.remove(project.id);
    expect(codeOf(() => issues.get(issue.id))).toBe("not_found");
  });

  it("keeps the newest closed ones only", () => {
    const { file, issues, list, store } = inbox();
    const oldest = file("0");
    issues.triage({ id: oldest.id, action: "dismiss" });
    store.db.prepare("UPDATE issues SET last_seen_at = '2020-01-01T00:00:00.000Z', closed_at = '2020-01-01T00:00:00.000Z'").run();
    for (let n = 1; n <= MAX_CLOSED_ISSUES; n++) issues.triage({ id: file(String(n)).id, action: "dismiss" });
    expect(list("closed")).toMatchObject({ open: 0, closed: MAX_CLOSED_ISSUES });
    expect(codeOf(() => issues.get(oldest.id))).toBe("not_found");
  });

  it("does not forget an issue in work for dismissals, only once its item is done", () => {
    const { file, issues, list, store, done, items, project } = inbox();
    const { issue, item } = issues.triage({ id: file("in work").id, action: "accept" });
    const known = issues.triage({ id: file("same").id, action: "duplicate", itemId: item!.id }).issue;
    store.db.prepare("UPDATE issues SET last_seen_at = '2020-01-01T00:00:00.000Z', closed_at = '2020-01-01T00:00:00.000Z'").run();
    for (let n = 0; n <= MAX_CLOSED_ISSUES; n++) issues.triage({ id: file(String(n)).id, action: "dismiss" });
    expect(list("closed").closed).toBe(MAX_CLOSED_ISSUES + 2);
    expect(file("in work")).toMatchObject({ id: issue.id, outcome: "repeated", state: "accepted" });
    expect(items.list({ projectId: project.id })).toHaveLength(1);
    expect(items.list({ projectId: project.key! })).toEqual(items.list({ projectId: project.id }));
    expect(codeOf(() => items.list({ workspaceId: "nope" }))).toBe("not_found");
    done(item!.id);
    issues.triage({ id: file("one more").id, action: "dismiss" });
    expect(list("closed").closed).toBe(MAX_CLOSED_ISSUES);
    expect(codeOf(() => issues.get(known.id))).toBe("not_found");
  });

  it("bounds the issues in work too", () => {
    const { file, issues, list, add } = inbox();
    const item = add("known");
    for (let n = 0; n <= MAX_CLOSED_ISSUES; n++) issues.triage({ id: file(String(n)).id, action: "duplicate", itemId: item.id });
    expect(list("closed").closed).toBe(MAX_CLOSED_ISSUES);
  });
});

describe("several issues at once", () => {
  it("are dismissed with one event, and those exactly are opened again", () => {
    const { file, issues, list, events, project } = inbox();
    const [a, b, c, before] = [file("a"), file("b"), file("c"), file("before")];
    issues.triage({ id: before.id, action: "dismiss" });
    events.length = 0;
    const done = issues.triageMany({ projectId: project.id, action: "dismiss", issues: [a.key!, b.id, a.id, before.id] });
    expect(done).toEqual({ issues: [{ id: a.id, key: a.key }, { id: b.id, key: b.key }], left: [{ id: before.id, key: before.key, state: "dismissed" }], open: 1, closed: 3 });
    expect(events.map((e) => [e.type, e.projectId, e.id])).toEqual([["issue.updated", project.id, project.id]]);
    events.length = 0;
    expect(issues.triageMany({ projectId: project.id, action: "reopen", issues: done.issues.map((i) => i.id) })).toMatchObject({ issues: [{ id: a.id }, { id: b.id }], left: [], open: 3, closed: 1 });
    expect(events).toHaveLength(1);
    expect(list().issues.map((i) => i.id).sort()).toEqual([a.id, b.id, c.id].sort());
    expect(issues.get(before.id).state).toBe("dismissed");
    // Once more, there is nothing to change or to tell.
    events.length = 0;
    expect(issues.triageMany({ projectId: project.id, action: "reopen", issues: [a.id] })).toMatchObject({ issues: [], left: [{ state: "open" }] });
    expect(events).toEqual([]);
  });

  it("are all the open ones of one reporter, by the name the inbox shows", () => {
    const { file, issues, list, project } = inbox();
    const mine = [file("a", { reporter: "cron  job" }), file("b", { reporter: "cron job" })];
    const other = file("c", { reporter: "cron" });
    const accepted = file("d", { reporter: "cron job" });
    issues.triage({ id: accepted.id, action: "accept" });
    expect(issues.triageMany({ projectId: project.id, action: "dismiss", reporter: "cron job" })).toMatchObject({ issues: mine.map((i) => ({ id: i.id })), left: [] });
    expect(list().issues.map((i) => i.id)).toEqual([other.id]);
    expect(issues.get(accepted.id).state).toBe("accepted");
    expect(issues.triageMany({ projectId: project.id, action: "dismiss", reporter: "nobody" }).issues).toEqual([]);
  });

  it("leave a decision made meanwhile as it is, and say when one is gone", () => {
    const { file, issues, project } = inbox();
    const [a, b] = [file("a"), file("b")];
    issues.triage({ id: a.id, action: "accept" });
    expect(issues.triageMany({ projectId: project.id, action: "dismiss", issues: [a.id, b.id, "gone"] })).toMatchObject({ issues: [{ id: b.id }], left: [{ id: a.id, state: "accepted" }, { id: "gone", key: null, state: null }] });
    expect(issues.triageMany({ projectId: project.id, action: "reopen", issues: [a.id, b.id] })).toMatchObject({ issues: [{ id: b.id }], left: [{ id: a.id, state: "accepted" }] });
  });

  it("refuse the whole for an issue of another project, or a call that names none", () => {
    const { file, issues, list, services, project, root } = inbox();
    const other = services.projects.create({ name: "other", path: gitRepo(mkdirs(root, "other")) });
    const a = file("a");
    const away = services.issues.file({ projectId: other.id, title: "x", reporter: "y" });
    for (const input of [{ issues: [a.id, away.id] }, {}, { issues: [] }, { issues: [a.id], reporter: "watcher" }]) {
      expect(codeOf(() => issues.triageMany({ projectId: project.id, action: "dismiss", ...input }))).toBe("invalid_argument");
    }
    expect(codeOf(() => issues.triageMany({ projectId: project.id, action: "reopen", reporter: "watcher" }))).toBe("invalid_argument");
    expect(list().open).toBe(1);
  });

  it("empty a full inbox and fill it again, older closed ones staying; without room for all, none opens", () => {
    const { file, issues, list, project } = inbox();
    for (let n = 0; n < MAX_CLOSED_ISSUES; n++) issues.triage({ id: file(`old ${n}`).id, action: "dismiss" });
    const old = list("closed").issues.map((i) => i.id);
    for (let n = 0; n < MAX_OPEN_ISSUES; n++) file(String(n));
    const done = issues.triageMany({ projectId: project.id, action: "dismiss", reporter: "watcher" });
    expect(done).toMatchObject({ open: 0, closed: MAX_CLOSED_ISSUES + MAX_OPEN_ISSUES });
    const ids = done.issues.map((i) => i.id);
    // Undone, it is as it was: the older dismissals are there too.
    expect(issues.triageMany({ projectId: project.id, action: "reopen", issues: ids })).toMatchObject({ left: [], open: MAX_OPEN_ISSUES, closed: MAX_CLOSED_ISSUES });
    expect(list("closed").issues.map((i) => i.id)).toEqual(old);
    issues.triageMany({ projectId: project.id, action: "dismiss", issues: ids });
    const news = file("news");
    expect(errorOf(() => issues.triageMany({ projectId: project.id, action: "reopen", issues: ids }))).toMatchObject({ code: "inbox_full", message: expect.stringContaining("room for 199, not 200") });
    expect(list().open).toBe(1);
    issues.triage({ id: news.id, action: "accept" });
    expect(issues.triageMany({ projectId: project.id, action: "reopen", issues: ids })).toMatchObject({ left: [], open: MAX_OPEN_ISSUES });
  });

  it("lose none of a batch larger than what is kept, until the next one is closed", () => {
    const { file, issues, list, done, project } = inbox();
    // Reports of finished work open again past the limit of the inbox.
    const back: string[] = [];
    for (let n = 0; n < 30; n++) {
      const { item } = issues.triage({ id: file(`back ${n}`).id, action: "accept" });
      back.push(item!.id);
    }
    for (let n = 0; n < MAX_OPEN_ISSUES; n++) file(String(n));
    for (const id of back) done(id);
    for (let n = 0; n < 30; n++) file(`back ${n}`);
    const total = MAX_OPEN_ISSUES + 30;
    expect(list().open).toBe(total);
    expect(issues.triageMany({ projectId: project.id, action: "dismiss", reporter: "watcher" })).toMatchObject({ open: 0, closed: total });
    expect(list("closed").issues).toHaveLength(total);
    // The next batch, or the next single one, brings them down to the limit first.
    const next = file("next");
    expect(issues.triageMany({ projectId: project.id, action: "dismiss", issues: [next.id] })).toMatchObject({ closed: MAX_CLOSED_ISSUES + 1 });
    issues.triage({ id: file("last").id, action: "dismiss" });
    expect(list("closed").closed).toBe(MAX_CLOSED_ISSUES);
  });
});

describe("a database from 0.4.3", () => {
  it("gets issues and moves together, as a new one does", () => {
    const home = tempDir();
    const migrations = tempDir();
    for (const m of loadMigrations().filter((m) => m.version <= 15)) writeFileSync(path.join(migrations, `${m.name}.sql`), m.sql);
    const old = Store.open({ home, migrationsDir: migrations });
    const root = tempDir();
    old.db.exec(`
      INSERT INTO workspaces (id, name, root_path, created_at, updated_at) VALUES ('w', 'w', '${root}', '2025', '2025');
      INSERT INTO statuses (id, scope_type, scope_id, key, label, position, kind, is_default) VALUES ('s1', 'workspace', 'w', 'todo', 'Todo', 0, 'backlog', 1);
      INSERT INTO projects (id, workspace_id, name, path, created_at, updated_at) VALUES ('p', 'w', 'p', '${root}/p', '2025', '2025');
    `);
    old.close();

    const upgraded = Store.open({ home });
    const fresh = Store.open({ home: tempDir() });
    const schema = (s: Store) => s.db.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY type, name").all();
    expect(schema(upgraded)).toEqual(schema(fresh));
    expect(upgraded.schemaVersion).toBe(fresh.schemaVersion);

    const { issues, moves } = createServices(upgraded);
    const issue = issues.file({ projectId: "p", title: "x", reporter: "watcher" });
    const { item } = issues.triage({ id: issue.id, action: "accept" });
    expect(moves.forItem(item!.id).map((m) => [m.from, m.to.key, m.by])).toEqual([[null, "todo", null]]);
    upgraded.close();
    fresh.close();
  });
});
