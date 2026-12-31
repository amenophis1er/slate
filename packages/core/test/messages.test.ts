import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_MESSAGES, MAX_MESSAGE_TEXT, MAX_NEWS, MAX_THREAD_QUESTIONS, NEWS_CHARS, NEWS_DAYS, SlateError, Store, createServices, loadMigrations, movedBy } from "../src/index.js";
import { commit, initRepo, sh } from "./git-helpers.js";
import { codeOf, errorOf, setup, tempDir } from "./helpers.js";

const refused = (made: Promise<unknown>) => made.then(() => "made", (err: unknown) => (err instanceof SlateError ? err.code : Promise.reject(err)));

function thread() {
  const s = setup();
  const item = s.add("Importer");
  const { messages, items } = s.services;
  const asAgent = <T>(fn: () => T) => movedBy("agent", fn, "claude-code");
  const asUser = <T>(fn: () => T) => movedBy("user", fn);
  const ask = (text = "Which format?", extra: Record<string, unknown> = {}) => asAgent(() => messages.post({ itemId: item.id, kind: "question", text, ...extra }));
  const handOff = (done: string, extra: Record<string, unknown> = {}) => asAgent(() => messages.post({ itemId: item.id, kind: "handoff", handoff: { done, left: "The rest", ...extra } }));
  return { ...s, item, messages, items, asAgent, asUser, ask, handOff };
}

describe("an item's thread", () => {
  it("keeps who wrote what, in order, and leaves the item's revision and the board file alone", async () => {
    const { item, messages, items, asAgent, asUser, events, project, services } = thread();
    expect(item.thread).toBeUndefined();
    events.length = 0;
    const note = await asAgent(() => messages.post({ itemId: item.key!, text: "  The parser\u0007 is slow.\r\nSee the profile. ", name: "Codex reviewer" }));
    expect(note).toMatchObject({ key: `${project.key}-M1`, itemId: item.id, kind: "note", text: "The parser is slow.\nSee the profile.", handoff: null, question: null, author: { by: "agent", name: "Codex reviewer", client: "claude-code" } });
    expect(events.map((e) => [e.type, e.projectId, e.id])).toEqual([["item.messages", project.id, item.id]]);
    await asUser(() => messages.post({ itemId: item.id, text: "Fine." }));
    await messages.post({ itemId: item.id, text: "From a script." });
    const { messages: all, openQuestions, item: on } = messages.forItem(item.key!);
    expect(all.map((m) => [m.key, m.author.by])).toEqual([[`${project.key}-M1`, "agent"], [`${project.key}-M2`, "user"], [`${project.key}-M3`, null]]);
    expect(openQuestions).toBe(0);
    expect(on).toEqual({ id: item.id, key: item.key, title: "Importer" });
    expect(items.get(item.id)).toMatchObject({ revision: item.revision, thread: { count: 3, openQuestions: 0, handoff: null, questions: [] } });
    expect(messages.get(note.key!.toLowerCase()).id).toBe(note.id);
    expect(services.export.project(project.id)).not.toContain("parser");
  });

  it("gives whoever picks the item up its last handoff and its open questions", async () => {
    const { item, items, project, ask, handOff } = thread();
    await handOff("Read the spec");
    const last = await handOff("Wrote the parser", { watchOut: "The cache is stale", branch: "slate/x", commit: "abc1234" });
    const question = await ask();
    const expected = { count: 3, openQuestions: 1, handoff: { id: last.id, handoff: { done: "Wrote the parser", left: "The rest", watchOut: "The cache is stale", branch: "slate/x", commit: "abc1234" } }, questions: [{ id: question.id }] };
    expect(items.get(item.id).thread).toMatchObject(expected);
    expect(items.next(project.id).item!.thread).toMatchObject(expected);
    expect(items.claim({ id: item.id, by: "me" }).thread).toMatchObject(expected);
    expect(items.board({ projectId: project.id }).columns.flatMap((c) => c.items)[0]!.openQuestions).toBe(1);
  });

  it("shows only the first open questions with the item, and counts them all", async () => {
    const { item, items, ask } = thread();
    for (let i = 0; i <= MAX_THREAD_QUESTIONS; i++) await ask(`Question ${i}`);
    const { questions, openQuestions } = items.get(item.id).thread!;
    expect([questions.length, questions[0]!.text, openQuestions]).toEqual([MAX_THREAD_QUESTIONS, "Question 0", MAX_THREAD_QUESTIONS + 1]);
  });

  it("takes a handoff's branch and commit from the directory worked in, when it is of the item's project", async () => {
    const { item, messages, project, root } = thread();
    initRepo(project.path);
    const sha = commit(project.path, "Start");
    sh(project.path, "checkout", "-q", "-b", "slate/work");
    const post = (cwd: string, extra = {}) => messages.post({ itemId: item.id, kind: "handoff", handoff: { done: "a", left: "b", ...extra }, cwd });
    expect((await post(project.path)).handoff).toMatchObject({ branch: "slate/work", commit: sha });
    expect((await post(project.path, { branch: "other" })).handoff).toMatchObject({ branch: "other", commit: null });
    expect((await post(root)).handoff).toMatchObject({ branch: null, commit: null });
    expect((await post(path.join(root, "gone"))).handoff).toMatchObject({ branch: null, commit: null });
    expect(await refused(post("app"))).toBe("invalid_argument");
  });

  it("refuses what a kind does not take, an empty text, and one too long", async () => {
    const { item, messages } = thread();
    const handoff = { done: "a", left: "b" };
    for (const wrong of [
      {},
      { text: " \u200b " },
      { text: "x".repeat(MAX_MESSAGE_TEXT + 1) },
      { kind: "handoff", text: "a" },
      { kind: "handoff", handoff: { done: "a" } },
      { kind: "handoff", handoff, text: "a" },
      { text: "a", handoff },
      { text: "a", to: "user" },
      { kind: "review", text: "a" },
      { kind: "handoff", handoff: { ...handoff, commit: "not a sha" } },
    ]) {
      expect(await refused(messages.post({ itemId: item.id, ...wrong } as never)), JSON.stringify(wrong).slice(0, 80)).toBe("invalid_argument");
    }
    expect(await refused(messages.post({ itemId: "SLT-999", text: "a" }))).toBe("not_found");
    expect(messages.forItem(item.id).messages).toEqual([]);
  });

  it("is bounded, and says so", async () => {
    const { item, messages, store, project } = thread();
    const add = store.db.prepare("INSERT INTO messages (id, number, project_id, item_id, kind, text, created_at) VALUES (?, ?, ?, ?, 'note', 'x', '2026')");
    for (let i = 0; i < MAX_MESSAGES; i++) add.run(`m${i}`, 1000 + i, project.id, item.id);
    expect(await refused(messages.post({ itemId: item.id, text: "one more" }))).toBe("thread_full");
    messages.remove("m0");
    expect((await messages.post({ itemId: item.id, text: "one more" })).key).toBe(`${project.key}-M1`);
  });

  it("goes with its item, and a number is not used again", async () => {
    const { item, messages, items, add, events } = thread();
    const first = await messages.post({ itemId: item.id, text: "a" });
    events.length = 0;
    messages.remove(first.key!);
    expect(events.map((e) => e.type)).toEqual(["item.messages"]);
    expect(codeOf(() => messages.get(first.id))).toBe("not_found");
    expect(codeOf(() => messages.remove(first.id))).toBe("not_found");
    const second = await messages.post({ itemId: item.id, text: "b" });
    expect(second.key).toMatch(/-M2$/);
    items.remove(item.id);
    expect(codeOf(() => messages.get(second.id))).toBe("not_found");
    expect((await messages.post({ itemId: add("Next").id, text: "c" })).key).toMatch(/-M3$/);
  });
});

describe("a question", () => {
  it("is for the user when an agent asks, and for an agent when the user does, unless it says", async () => {
    const { item, messages, ask, asUser } = thread();
    const asked = async (made: ReturnType<typeof ask>) => (await made).question;
    expect(await asked(ask())).toEqual({ to: "user", resolved: null });
    expect(await asked(ask("Anyone?", { to: "agent" }))).toEqual({ to: "agent", resolved: null });
    expect(await asked(asUser(() => messages.post({ itemId: item.id, kind: "question", text: "Why?" })))).toEqual({ to: "agent", resolved: null });
    expect(await asked(messages.post({ itemId: item.id, kind: "question", text: "Script?" }))).toEqual({ to: "user", resolved: null });
  });

  it("stays open until it is resolved, once, with who answered", async () => {
    const { item, messages, items, ask, asUser } = thread();
    const { id, key } = await ask();
    const done = asUser(() => messages.resolve({ id: key!, answer: "CSV" }));
    expect(done.question!.resolved).toMatchObject({ answer: "CSV", author: { by: "user", name: null, client: null } });
    expect(items.get(item.id).thread!.openQuestions).toBe(0);
    expect(messages.resolve({ id, answer: "CSV" })).toEqual(done);
    expect(messages.resolve({ id })).toEqual(done);
    expect(errorOf(() => messages.resolve({ id, answer: "JSON" })).code).toBe("conflict");
    const note = await messages.post({ itemId: item.id, text: "a" });
    expect(errorOf(() => messages.resolve({ id: note.id })).message).toContain("is a note");
  });

  it("is said when the item is done with one open, and the move goes through", async () => {
    const { item, items, ask, messages } = thread();
    items.update({ id: item.id, details: "- [ ] one\n- [x] two" });
    const { id } = await ask();
    expect(items.move({ id: item.id, status: "done" })).toMatchObject({ status: "done", warning: "1 of its 2 checklist points is not ticked, and a question in its thread is still open" });
    items.move({ id: item.id, status: "backlog" });
    items.update({ id: item.id, details: null });
    await ask("Another?");
    expect(items.move({ id: item.id, status: "done" }).warning).toBe("2 questions in its thread are still open");
    items.move({ id: item.id, status: "backlog" });
    for (const m of messages.forItem(item.id).messages) messages.resolve({ id: m.id });
    expect(items.move({ id: item.id, status: "done" }).warning).toBeUndefined();
    expect(id).toBeTruthy();
  });

  it("to the user waits in one list across projects, the oldest first, without those of archived ones", async () => {
    const { messages, services, workspace, project, item, ask } = thread();
    const trip = services.projects.create({ name: "Trip", workspaceId: workspace.id });
    const other = services.items.create({ projectId: trip.id, title: "Book" });
    const first = await ask();
    const second = await messages.post({ itemId: other.id, kind: "question", text: "When?" });
    await ask("For an agent", { to: "agent" });
    const waiting = messages.waiting();
    expect(waiting.count).toBe(2);
    const counted = () => Object.fromEntries(services.overview().workspaces.flatMap((w) => w.projects.map((p) => [p.name, p.waitingQuestions])));
    expect(counted()).toEqual({ app: 1, Trip: 1 });
    expect(waiting.questions).toMatchObject([
      { id: first.id, item: { id: item.id, key: item.key, title: "Importer" }, project: { id: project.id, key: project.key, name: "app" } },
      { id: second.id, item: { id: other.id }, project: { id: trip.id, name: "Trip" } },
    ]);
    const elsewhere = services.workspaces.create({ name: "other", rootPath: tempDir() });
    expect(messages.waiting({ workspaceId: workspace.id }).count).toBe(2);
    expect(messages.waiting({ workspaceId: elsewhere.id })).toEqual({ count: 0, questions: [] });
    expect(codeOf(() => messages.waiting({ workspaceId: "nope" }))).toBe("not_found");
    for (const ref of [trip.id, trip.key!]) expect(messages.waiting({ projectId: ref })).toMatchObject({ count: 1, questions: [{ id: second.id }] });
    expect(messages.waiting({ workspaceId: elsewhere.id, projectId: trip.id }).count).toBe(0);
    expect(codeOf(() => messages.waiting({ projectId: "nope" }))).toBe("not_found");
    messages.resolve({ id: first.id });
    services.projects.archive({ id: trip.id, archived: true });
    expect(messages.waiting()).toEqual({ count: 0, questions: [] });
    expect(messages.waiting({ workspaceId: workspace.id }).count).toBe(0);
    expect(messages.waiting({ projectId: trip.id }).count).toBe(1);
  });
});

describe("messages on a project itself", () => {
  it("are kept apart from the items', and take notes and questions only", async () => {
    const { item, messages, items, services, project, events, asAgent, store } = thread();
    await messages.post({ itemId: item.id, text: "On the item" });
    events.length = 0;
    const note = await asAgent(() => messages.post({ projectId: project.key!, text: "Staging moved.", name: "ops" }));
    const question = await asAgent(() => messages.post({ projectId: project.id, kind: "question", text: "May I freeze main?" }));
    expect(note).toMatchObject({ key: `${project.key}-M2`, projectId: project.id, itemId: null, kind: "note", author: { by: "agent", name: "ops" } });
    expect(note).not.toHaveProperty("after");
    expect(events.map((e) => [e.type, e.projectId, e.id])).toEqual([["project.messages", project.id, project.id], ["project.messages", project.id, project.id]]);
    expect(messages.forProject(project.key!)).toEqual({ project: { id: project.id, key: project.key, name: project.name }, openQuestions: 1, messages: [note, question] });
    expect(messages.forItem(item.id).messages.map((m) => m.text)).toEqual(["On the item"]);
    expect(items.board({ projectId: project.id }).columns.flatMap((c) => c.items).some((i) => i.openQuestions)).toBe(false);
    expect(messages.waiting()).toMatchObject({ count: 1, questions: [{ id: question.id, item: null, project: { id: project.id } }] });
    expect(services.overview().workspaces[0]!.projects.find((p) => p.id === project.id)!.waitingQuestions).toBe(1);

    expect(messages.resolve({ id: question.key!, answer: "Yes" }).question!.resolved!.answer).toBe("Yes");
    expect(messages.waiting().count).toBe(0);
    expect(store.db.prepare("SELECT count(*) AS n FROM arrivals").get()).toEqual({ n: 0 });
    messages.remove(note.id);
    expect(messages.forProject(project.id).messages.map((m) => m.id)).toEqual([question.id]);

    const handoff = { done: "a", left: "b" };
    for (const wrong of [{ text: "x" }, { itemId: item.id, projectId: project.id, text: "x" }, { projectId: project.id, kind: "handoff" as const, handoff }, { projectId: project.id, handoff }]) expect(await refused(messages.post(wrong))).toBe("invalid_argument");
    expect(await refused(messages.post({ projectId: "nope", text: "x" }))).toBe("not_found");
    expect(await refused(messages.post({ projectId: services.personal.ensure().id, text: "x" }))).toBe("invalid_argument");
  });

  it("give who starts work there the newest notes and the open questions to agents", async () => {
    const { item, messages, items, project, store, asUser } = thread();
    const board = () => items.board({ projectId: project.id }).projectMessages;
    expect(board()).toBeUndefined();
    expect(items.next(project.id)).not.toHaveProperty("projectMessages");
    await messages.post({ projectId: project.id, kind: "question", text: "For the user" });
    expect(board()).toBeUndefined();
    const old = await messages.post({ projectId: project.id, text: "Old" });
    const asked = await asUser(() => messages.post({ projectId: project.id, kind: "question", text: "Who has the lock?" }));
    store.db.prepare("UPDATE messages SET created_at = ? WHERE id IN (?, ?)").run(new Date(Date.now() - (NEWS_DAYS + 30) * 86_400_000).toISOString(), old.id, asked.id);
    expect(board()).toMatchObject({ count: 3, notes: [], questions: [{ id: asked.id }], openQuestions: 1 });
    for (let i = 0; i <= MAX_NEWS; i++) await messages.post({ projectId: project.id, text: `Note ${i}` });
    const long = await messages.post({ projectId: project.id, text: `${"x".repeat(NEWS_CHARS - 1)}😀 and more` });
    const news = board()!;
    expect(news.notes.map((m) => m.text!.slice(0, 6))).toEqual([...Array.from({ length: MAX_NEWS - 1 }, (_, i) => `Note ${i + 2}`), "xxxxxx"]);
    expect(news.notes.at(-1)).toMatchObject({ id: long.id, cut: true, text: `${"x".repeat(NEWS_CHARS - 1)}…` });
    expect(news.notes[0]).not.toHaveProperty("cut");
    expect(items.next(project.id).projectMessages).toEqual(news);
    expect(items.claim({ id: item.id, by: "me" }).projectMessages).toEqual(news);
    expect(items.get(item.id)).not.toHaveProperty("projectMessages");
  });

  it("have a limit of their own", async () => {
    const { item, messages, project, store } = thread();
    const insert = store.db.prepare("INSERT INTO messages (id, number, project_id, kind, text, created_at) VALUES (?, ?, ?, 'note', 'x', '2025')");
    for (let i = 0; i < MAX_MESSAGES; i++) insert.run(`x${i}`, 1000 + i, project.id);
    expect(await refused(messages.post({ projectId: project.id, text: "x" }))).toBe("thread_full");
    expect(await refused(messages.post({ itemId: item.id, text: "x" }))).toBe("made");
  });

  it("came with a rebuilt table that lost no message, answer or arrival, and reuses no place in their order", async () => {
    const [home, migrations, root] = [tempDir(), tempDir(), tempDir()];
    for (const m of loadMigrations().filter((m) => m.version <= 26)) writeFileSync(path.join(migrations, `${m.name}.sql`), m.sql);
    const old = Store.open({ home, migrationsDir: migrations });
    old.db.exec(`
      INSERT INTO workspaces (id, name, root_path, created_at, updated_at) VALUES ('w', 'w', '${root}', '2025', '2025');
      INSERT INTO statuses (id, scope_type, scope_id, key, label, position, kind, is_default) VALUES ('s1', 'workspace', 'w', 'todo', 'Todo', 0, 'backlog', 1);
      INSERT INTO projects (id, workspace_id, name, path, next_message_number, created_at, updated_at) VALUES ('p', 'w', 'p', '${root}/p', 3, '2025', '2025');
      INSERT INTO items (id, project_id, title, status, sort_key, created_at, updated_at) VALUES ('i', 'p', 'Importer', 'todo', 'a0', '2025', '2025');
      INSERT INTO messages (id, number, project_id, item_id, kind, text, todo, watch_out, branch, commit_sha, written_by, name, client, for_user, answer, answered_by, answer_name, answer_client, resolved_at, created_at) VALUES
        ('q', 1, 'p', 'i', 'question', 'x', NULL, NULL, NULL, NULL, 'agent', 'a', 'c', 0, 'yes', 'user', 'n', 'd', '2026', '2025'),
        ('h', 2, 'p', 'i', 'handoff', 'done', 'left', 'out', 'b', 'abcd', 'agent', 'a', 'c', NULL, NULL, NULL, NULL, NULL, NULL, '2025');
      INSERT INTO arrivals (item_id, kind, message_id, name) VALUES ('i', 'question', 'q', 'a'), ('i', 'answer', 'q', 'n'), ('i', 'handoff', 'h', 'a'), ('i', 'review', NULL, 'gone');
      DELETE FROM arrivals WHERE seq = 4;
    `);
    const all = (s: Store) => [s.db.prepare("SELECT * FROM messages ORDER BY number").all(), s.db.prepare("SELECT * FROM arrivals ORDER BY seq").all()];
    const before = all(old);
    expect(before.map((rows) => rows.length)).toEqual([2, 3]);
    old.close();
    const upgraded = Store.open({ home });
    expect(all(upgraded)).toEqual(before);
    expect(upgraded.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(upgraded.db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'arrivals_%' AND type = 'table' OR name = 'messages_new'").all()).toEqual([]);
    const { messages } = createServices(upgraded);
    await messages.post({ itemId: "i", kind: "handoff", handoff: { done: "a", left: "b" } });
    expect(upgraded.db.prepare("SELECT max(seq) AS n FROM arrivals").get()).toEqual({ n: 5 });
    messages.remove("h");
    expect(upgraded.db.prepare("SELECT seq FROM arrivals ORDER BY seq").all()).toEqual([{ seq: 1 }, { seq: 2 }, { seq: 5 }]);
    upgraded.close();
  });
});
