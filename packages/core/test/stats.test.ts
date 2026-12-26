import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { codeOf, gitRepo, mkdirs, setup } from "./helpers.js";

// Weeks are the machine's own: these dates are read in one zone wherever the test runs.
const zone = process.env.TZ;
beforeAll(() => void (process.env.TZ = "Europe/Paris"));
afterAll(() => void (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A board with a clock: `on("2026-03-02")` is that day at noon, a Monday. */
function board() {
  let now = "2026-03-02T12:00:00.000Z";
  const made = setup({ now: () => now });
  const { services, project } = made;
  const names = (ids: string[], cards = services.stats({ projectId: project.id }).cards) => ids.map((id) => cards[id]!.title);
  return {
    ...made,
    names,
    on: (day: string, time = "12:00:00.000") => void (now = `${day}T${time}Z`),
    mv: (id: string, status: string) => services.items.move({ id, status }),
    stats: () => services.stats({ projectId: project.id }),
  };
}

describe("stats", () => {
  it("a new project says nothing it does not know", () => {
    const { stats } = board();
    expect(stats()).toMatchObject({
      open: [], done: 0, review: [], stuck: [], stale: [], blocked: [], waitedFor: [], weeks: [], createdToDone: null, startedToDone: null, priorities: [], milestones: [], tags: [], projects: [], cards: {}, movesSince: null,
    });
    expect(stats().stays!.map((s) => [s.key, s.time])).toEqual([["backlog", null], ["planned", null], ["in_motion", null], ["to_test", null]]);
  });

  it("counts weeks from the first item, by the local Monday, with how many were open at the end of each", () => {
    const { on, add, mv, stats, names } = board();
    const a = add("a");
    // Sunday 23:30 in Paris, then Monday 00:30, which is still Sunday in UTC.
    on("2026-03-08", "22:30:00.000");
    add("b");
    on("2026-03-08", "23:30:00.000");
    add("c");
    on("2026-03-17");
    mv(a.id, "done");
    // The clocks go forward on 29 March: a week with an hour less is still one week.
    on("2026-03-31");
    add("d");
    const { weeks } = stats();
    expect(weeks.map((w) => [w.start, names(w.made), names(w.finished), w.open])).toEqual([
      ["2026-03-02", ["a", "b"], [], 2],
      ["2026-03-09", ["c"], [], 3],
      ["2026-03-16", [], ["a"], 2],
      ["2026-03-23", [], [], 2],
      ["2026-03-30", ["d"], [], 3],
    ]);
    on("2026-12-01");
    expect(stats().weeks).toHaveLength(12);
  });

  it("measures from created to done, and from started to done only where the start was recorded", () => {
    const { store, on, add, mv, stats, names } = board();
    const old = add("old");
    mv(old.id, "in_motion");
    // As one made before moves were recorded: what is known of it begins when it next moves.
    store.db.prepare("DELETE FROM item_moves WHERE item_id = ?").run(old.id);
    const items = ["a", "b", "c"].map((t) => add(t));
    const skipped = add("skipped");
    add("done when it was added", { status: "done" });
    items.forEach((i, n) => {
      on(`2026-03-0${3 + n}`);
      mv(i.id, "in_motion");
    });
    mv(old.id, "planned");
    mv(old.id, "in_motion");
    on("2026-03-07");
    for (const i of [...items, skipped, old]) mv(i.id, "done");
    const s = stats();
    expect(s.createdToDone).toMatchObject({ median: 5 * DAY, slow: 5 * DAY });
    expect(names(s.createdToDone!.items).sort()).toEqual(["a", "b", "c", "old", "skipped"]);
    expect(s.startedToDone).toMatchObject({ median: 3 * DAY, slow: 4 * DAY });
    expect(names(s.startedToDone!.items)).toEqual(["a", "b", "c"]);
    expect(s.done).toBe(6);
    // What was finished long ago does not say how it goes now.
    on("2026-12-01");
    expect(stats()).toMatchObject({ createdToDone: null, startedToDone: null });
  });

  it("the median of an even number is between the two in the middle", () => {
    const { on, add, mv, stats } = board();
    const [a, b] = [add("a"), add("b")];
    on("2026-03-03");
    mv(a.id, "done");
    on("2026-03-05");
    mv(b.id, "done");
    expect(stats().createdToDone).toMatchObject({ median: 2 * DAY, slow: 3 * DAY });
  });

  it("adds up an item's stays in a column, and leaves out one of which the start or the end is not known", () => {
    const { store, on, add, mv, stats, names } = board();
    const a = add("a");
    const old = add("old");
    store.db.prepare("DELETE FROM item_moves WHERE item_id = ?").run(old.id);
    on("2026-03-03");
    mv(a.id, "in_motion");
    mv(old.id, "in_motion");
    on("2026-03-04");
    mv(a.id, "to_test");
    on("2026-03-05");
    mv(a.id, "in_motion");
    on("2026-03-08");
    mv(a.id, "to_test");
    mv(old.id, "to_test");
    on("2026-03-20");
    const time = Object.fromEntries(stats().stays!.map((s) => [s.key, s.time]));
    expect(time.backlog).toMatchObject({ median: DAY, items: [a.id] });
    expect(time.in_motion).toMatchObject({ median: 4.5 * DAY, slow: 5 * DAY });
    expect(names(time.in_motion!.items)).toEqual(["old", "a"]);
    expect(time.to_test).toMatchObject({ median: DAY, items: [a.id] });
    expect(time.planned).toBeNull();
  });

  it("is stale after 14 days without a change, a message, a review or what follows from them, and stuck when it was started", async () => {
    const { services, on, add, stats, names } = board();
    const [waiting, started, talked, reviewed] = ["waiting", "started", "talked", "reviewed"].map((t, i) => add(t, i ? { status: "in_motion" } : {}));
    add("finished", { status: "done" });
    on("2026-03-10");
    services.messages.post({ itemId: talked!.id, kind: "note", text: "Still on it" });
    await services.reviews.start({ itemId: reviewed!.id, commit: "abc1234", reviewer: "Codex" });
    on("2026-03-16", "11:59:59.999");
    expect(stats()).toMatchObject({ stale: [], stuck: [] });
    on("2026-03-16");
    expect(names(stats().stale)).toEqual(["waiting", "started"]);
    expect(stats().stuck).toEqual([started!.id]);
    services.items.update({ id: waiting!.id, title: "looked at" });
    expect(stats().stale).toEqual([started!.id]);
    services.refs.add({ itemId: started!.id, type: "url", target: "https://example.com/plan" });
    expect(stats().stale).toEqual([]);

    // An answer, and a finding settled, a while after the question and the review.
    const question = await services.messages.post({ itemId: talked!.id, kind: "question", text: "CSV or JSON?" });
    const review = await services.reviews.start({ itemId: reviewed!.id, commit: "abc1234", reviewer: "Fable" });
    const { findings } = services.reviews.file({ id: review.id, verdict: "changes", findings: [{ text: "Slow", severity: "low" }] });
    on("2026-03-25");
    services.messages.resolve({ id: question.id, answer: "CSV" });
    await services.reviews.settle({ findings: [{ finding: findings[0]!.key!, state: "declined", reason: "It is not" }] });
    on("2026-04-02");
    expect(names(stats().stale)).toEqual(["looked at", "started"]);
  });

  it("names what the most others wait for, through others and from another project, and no finished one", () => {
    const { services, root, add, mv, stats, names, project } = board();
    const lib = services.projects.create({ name: "lib", path: gitRepo(mkdirs(root, "lib")) });
    const outside = services.items.create({ projectId: lib.id, title: "outside" });
    const [a, b, c, d] = ["a", "b", "c", "d"].map((t) => add(t));
    const block = (from: { id: string }, to: { id: string }) => services.links.add({ fromId: from.id, toId: to.id, kind: "blocks" });
    block(outside, a!);
    block(a!, b!);
    block(b!, c!);
    block(d!, c!);
    const s = stats();
    expect(names(s.blocked)).toEqual(["a", "b", "c"]);
    expect(s.waitedFor.map((w) => [s.cards[w.id]!.title, names(w.items)])).toEqual(expect.arrayContaining([["outside", ["a", "b", "c"]], ["a", ["b", "c"]], ["b", ["c"]], ["d", ["c"]]]));
    expect(s.waitedFor.map((w) => w.items.length)).toEqual([3, 2, 1, 1]);
    expect(s.cards[outside.id]).toMatchObject({ projectId: lib.id });
    // Seen from the other project nothing of its own is blocked.
    expect(services.stats({ projectId: lib.id })).toMatchObject({ blocked: [], waitedFor: [] });
    mv(a!.id, "done");
    expect(names(stats().blocked)).toEqual(["b", "c"].filter((t) => t !== "b"));
    expect(services.stats({ projectId: project.id }).waitedFor).toHaveLength(2);
  });

  it("groups the open items by column, priority, milestone, tag and age", () => {
    const { services, project, on, add, stats, names } = board();
    services.projects.update({ id: project.id, milestones: ["First", "Second"] });
    add("a", { priority: 3, tags: ["ui", "api"], milestone: "Second" });
    on("2026-03-20");
    add("b", { status: "in_motion", tags: ["ui"] });
    add("c", { milestone: "First" });
    add("d", { status: "done", tags: ["ui"], priority: 3 });
    const s = stats();
    const read = (list: { name: string | null; items: string[] }[]) => list.map((g) => [g.name, names(g.items)]);
    expect(read(s.columns)).toEqual([["Backlog", ["a", "c"]], ["Planned", []], ["In motion", ["b"]], ["To test", []]]);
    expect(read(s.priorities)).toEqual([["High", ["a"]], ["None", ["c", "b"]]]);
    expect(read(s.milestones!)).toEqual([["First", ["c"]], ["Second", ["a"]], [null, ["b"]]]);
    expect(read(s.tags)).toEqual([["ui", ["a", "b"]], ["api", ["a"]]]);
    expect(read(s.ages).filter(([, items]) => items!.length)).toEqual([["Under a week", expect.arrayContaining(["b", "c"])], ["2 to 4 weeks", ["a"]]]);
    expect(s.ages.flatMap((g) => g.items)).toHaveLength(3);
  });

  it("counts the user's projects together or one workspace's, without the archived ones", () => {
    const { services, project, root, workspace, add } = board();
    add("a", { status: "to_test" });
    const lib = services.projects.create({ name: "lib", path: gitRepo(mkdirs(root, "lib")) });
    const gone = services.projects.create({ name: "gone", path: gitRepo(mkdirs(root, "gone")) });
    services.items.create({ projectId: lib.id, title: "b" });
    services.items.create({ projectId: gone.id, title: "c" });
    services.projects.archive({ id: gone.id, archived: true });
    services.personal.ensure();
    const s = services.stats();
    expect(s.projects.map((p) => [p.name, p.open.length, p.review.length])).toEqual([["app", 1, 1], ["lib", 1, 0]]);
    expect(s).toMatchObject({ milestones: null, stays: null });
    expect(s.columns.map((c) => [c.name, c.items.length])).toEqual([["Not started", 1], ["In motion", 0], ["Ready to check", 1]]);
    expect(services.stats({ workspaceId: workspace.id })).toEqual(s);
    expect(codeOf(() => services.stats({ projectId: project.id, workspaceId: workspace.id }))).toBe("invalid_argument");
    expect(codeOf(() => services.stats({ workspaceId: "nope" }))).toBe("not_found");
    // Every item a figure names is told.
    const ids = [...s.open, ...s.weeks.flatMap((w) => [...w.made, ...w.finished]), ...s.projects.flatMap((p) => p.finished)];
    for (const id of ids) expect(s.cards[id]).toBeDefined();
  });
});
