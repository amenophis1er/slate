import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REVIEW_WRITING_MS, SlateError, Store, createServices, loadMigrations, movedBy } from "../src/index.js";
import { codeOf, setup, tempDir } from "./helpers.js";

const refused = (made: Promise<unknown>) => made.then(() => "made", (err: unknown) => (err instanceof SlateError ? err.code : Promise.reject(err)));

function waiting(wakes = 6) {
  let at = Date.parse("2026-12-01T10:00:00Z");
  const s = setup({ now: () => new Date(at).toISOString() });
  const item = s.add("Importer");
  const { messages, reviews, waits } = s.services;
  if (wakes) waits.allow({ itemId: item.id, wakes });
  const handoff = (name = "builder") => messages.post({ itemId: item.id, kind: "handoff", handoff: { done: "secret words", left: "b" }, name });
  const wait = (more: Record<string, unknown> = {}) => waits.wait({ itemId: item.id, seconds: 0, ...more });
  const left = () => messages.forItem(item.id).wakes;
  return { ...s, item, messages, reviews, waits, handoff, wait, left, pass: (ms: number) => void (at += ms), p: s.project.key };
}

describe("waiting on an item", () => {
  it("is off until allowed, and stops when its wake-ups are used up", async () => {
    const { item, waits, wait, handoff, left, events } = waiting(0);
    expect(left()).toBeNull();
    expect(await refused(wait())).toBe("wakes_off");
    events.length = 0;
    expect(waits.allow({ itemId: item.key!, wakes: 2 })).toMatchObject({ item: { key: item.key }, wakes: 2 });
    expect(events.map((e) => [e.type, e.id])).toEqual([["item.wakes", item.id]]);
    // Nothing there costs nothing.
    const { after } = await wait();
    await handoff();
    await handoff();
    const first = await wait({ after });
    expect(first).toMatchObject({ arrived: [{ kind: "handoff" }, { kind: "handoff" }], wakes: 1 });
    await handoff();
    expect(await wait({ after: first.after })).toMatchObject({ arrived: [{}], wakes: 0 });
    expect(left()).toBe(0);
    expect(await refused(wait({ after: 0 }))).toBe("wakes_off");
    waits.allow({ itemId: item.id, wakes: 0 });
    expect(left()).toBeNull();
    expect(codeOf(() => waits.allow({ itemId: item.id, wakes: 51 }))).toBe("invalid_argument");
  });

  it("names what arrived and never what it says, nor what wakes no agent", async () => {
    const { item, messages, wait, handoff, p, add } = waiting();
    const start = await wait();
    expect(start).toMatchObject({ arrived: [], wakes: 6 });
    await messages.post({ itemId: item.id, text: "a note" });
    const asked = await messages.post({ itemId: item.id, kind: "question", text: "for the user", name: "builder" });
    await messages.post({ itemId: add("Other").id, kind: "handoff", handoff: { done: "a", left: "b" } });
    expect((await wait({ after: start.after })).arrived).toEqual([]);
    await handoff();
    messages.resolve({ id: asked.id, answer: "yes" });
    messages.resolve({ id: asked.id, answer: "yes" });
    await movedBy("user", () => messages.post({ itemId: item.id, kind: "question", text: "why?" }));
    const found = await wait({ after: start.after });
    expect(found.arrived).toEqual([{ kind: "handoff", key: `${p}-M4` }, { kind: "answer", key: `${p}-M2` }, { kind: "question", key: `${p}-M5` }]);
    expect(JSON.stringify(found)).not.toContain("secret");
    // Its own is left out, and so are kinds it does not wait for.
    expect((await wait({ after: 0, as: "Builder" })).arrived.map((a) => a.kind)).toEqual(["answer", "question"]);
    expect((await wait({ after: 0, kinds: ["answer"] })).arrived).toEqual([{ kind: "answer", key: `${p}-M2` }]);
    // What was left out is passed over for good.
    const { after } = await wait({ after: found.after - 1, as: "builder", kinds: ["review"] });
    expect(after).toBe(found.after);
    messages.remove(asked.id);
    expect((await wait({ after: 0 })).arrived.map((a) => a.kind)).toEqual(["handoff", "question"]);
  });

  it("wakes once for the reviews of a round, when all of them can be read", async () => {
    const { item, reviews, wait, pass, p } = waiting();
    const { after } = await wait();
    const start = (reviewer: string, commit = "aaaa1111") => reviews.start({ itemId: item.id, reviewer, commit });
    const [a, b] = [await start("Codex"), await start("Fable")];
    reviews.file({ id: a.id, verdict: "clear" });
    expect((await wait({ after })).arrived).toEqual([]);
    reviews.file({ id: b.id, verdict: "clear" });
    const both = await wait({ after });
    expect(both).toMatchObject({ arrived: [{ kind: "review", key: `${p}-R1` }, { kind: "review", key: `${p}-R2` }], wakes: 5 });
    // One started later holds both back again, told already or not: they arrive again with it.
    const third = await start("Security");
    expect((await wait({ after })).arrived).toEqual([]);
    reviews.file({ id: third.id, verdict: "clear" });
    const again = await wait({ after });
    expect(again.arrived.map((a) => a.key)).toEqual([1, 2, 3].map((n) => `${p}-R${n}`));
    // One that is never filed holds the others back for its time only; one deleted, no longer.
    const [c] = [await start("Codex", "bbbb2222"), await start("Gone", "bbbb2222")];
    reviews.file({ id: c.id, verdict: "clear" });
    expect((await wait({ after: again.after })).arrived).toEqual([]);
    pass(REVIEW_WRITING_MS);
    const late = await wait({ after: again.after });
    expect(late.arrived).toEqual([{ kind: "review", key: `${p}-R4` }]);
    const [d, e] = [await start("Codex", "cccc3333"), await start("Gone", "cccc3333")];
    reviews.file({ id: d.id, verdict: "clear" });
    reviews.remove(e.id);
    expect((await wait({ after: late.after })).arrived).toEqual([{ kind: "review", key: `${p}-R6` }]);
  });

  it("says where to wait from to who writes, where waiting is allowed", async () => {
    const { item, messages, reviews, waits, handoff, wait } = waiting();
    const mine = await handoff();
    await messages.post({ itemId: item.id, kind: "question", to: "agent", text: "quick" });
    expect((await wait({ after: mine.after })).arrived).toEqual([{ kind: "question", key: expect.any(String) }]);
    expect(await reviews.create({ itemId: item.id, reviewer: "Codex", commit: "aaaa1111", verdict: "clear" })).toMatchObject({ after: 3 });
    waits.allow({ itemId: item.id, wakes: 0 });
    expect(await handoff()).not.toHaveProperty("after");
  });

  it("names the rest with the next wait when much arrived", async () => {
    const { handoff, wait } = waiting();
    for (let i = 0; i < 60; i++) await handoff();
    const first = await wait({ after: 0 });
    expect(first.arrived).toHaveLength(50);
    expect((await wait({ after: first.after })).arrived).toHaveLength(10);
  });

  it("waits for it, and ends when it is turned off, given up or its item is deleted", async () => {
    const { item, waits, services, wait, handoff, left } = waiting();
    const soon = wait({ seconds: 20 });
    await handoff();
    expect((await soon).arrived).toHaveLength(1);
    const cut = new AbortController();
    const given = waits.wait({ itemId: item.id, seconds: 20 }, cut.signal);
    cut.abort();
    await expect(given).rejects.toThrow();
    await handoff();
    expect(left()).toBe(5);
    const off = wait({ seconds: 20 });
    waits.allow({ itemId: item.id, wakes: 0 });
    expect(await refused(off)).toBe("wakes_off");
    waits.allow({ itemId: item.id, wakes: 1 });
    const gone = wait({ seconds: 20 });
    services.items.remove(item.id);
    expect(await refused(gone)).toBe("not_found");
  });
});

describe("a database from before waiting", () => {
  it("has what was left already in order, and a round still being written once it is whole", async () => {
    const [home, migrations, root] = [tempDir(), tempDir(), tempDir()];
    for (const m of loadMigrations().filter((m) => m.version <= 25)) writeFileSync(path.join(migrations, `${m.name}.sql`), m.sql);
    const old = Store.open({ home, migrationsDir: migrations });
    const start = Date.now() - 10 * 60_000;
    const at = (minute: number) => new Date(start + minute * 60_000).toISOString();
    const review = (id: string, n: number, filed: string | null, started = at(0)) => `INSERT INTO reviews (id, number, project_id, item_id, commit_sha, round, name, created_at, filed_at, verdict) VALUES ('${id}', ${n}, 'p', 'i', 'aaaa${n === 1 ? 1 : 2}', ${n === 1 ? 1 : 2}, 'Codex', '${started}', ${filed ? `'${filed}', 'clear'` : "NULL, NULL"});`;
    old.db.exec(`
      INSERT INTO workspaces (id, name, root_path, created_at, updated_at) VALUES ('w', 'w', '${root}', '2025', '2025');
      INSERT INTO statuses (id, scope_type, scope_id, key, label, position, kind, is_default) VALUES ('s1', 'workspace', 'w', 'todo', 'Todo', 0, 'backlog', 1);
      INSERT INTO projects (id, workspace_id, name, path, created_at, updated_at) VALUES ('p', 'w', 'p', '${root}/p', '2025', '2025');
      INSERT INTO items (id, project_id, title, status, sort_key, created_at, updated_at) VALUES ('i', 'p', 'Importer', 'todo', 'a0', '2025', '2025');
      INSERT INTO messages (id, number, project_id, item_id, kind, text, for_user, created_at, resolved_at) VALUES
        ('q', 1, 'p', 'i', 'question', 'x', 1, '${at(1)}', '${at(4)}'), ('n', 2, 'p', 'i', 'note', 'x', NULL, '${at(2)}', NULL), ('h', 3, 'p', 'i', 'handoff', 'x', NULL, '${at(3)}', NULL);
      ${review("r1", 1, at(2))} ${review("r2", 2, at(5))} ${review("r3", 3, null)}
      ${review("r4", 4, at(6)).replace("aaaa2', 2", "aaaa4', 3")} ${review("r5", 5, null, at(-180)).replace("aaaa2', 2", "aaaa4', 3")}
    `);
    old.close();
    const upgraded = Store.open({ home });
    const { waits, reviews } = createServices(upgraded, { now: () => at(7) });
    waits.allow({ itemId: "i", wakes: 5 });
    const kinds = async (after: number) => (await waits.wait({ itemId: "i", after, seconds: 0 })).arrived.map((a) => a.kind);
    expect(await kinds(0)).toEqual(["review", "handoff", "answer", "review"]);
    reviews.file({ id: "r3", verdict: "clear" });
    expect(await kinds(4)).toEqual(["review", "review"]);
    upgraded.close();
  });
});
