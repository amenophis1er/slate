// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, type ItemDetail, type ItemPatch } from "../src/api";
import { cardsNow, dismissProblem, saveCard, useCardSaves, withChanges } from "../src/cardSaves";
import { Unreachable } from "../src/inOrder";

// Outside a page: what it would show, as it is when asked.
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), useSyncExternalStore: (_: unknown, now: () => unknown) => now() }));

afterEach(async () => {
  for (const p of useCardSaves().problems) dismissProblem(p.n);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

let ids = 0;
/** A card on a server that can be away, or lose its answers; and the page's changes to it. */
function card(first: Partial<ItemDetail> = {}) {
  vi.useFakeTimers();
  const id = `card-${++ids}`;
  let kept = { id, key: "SHOP-1", projectId: "shop", title: "Door", details: "- [ ] one\n- [ ] two", milestone: null, priority: 0, tags: ["a"], revision: 1, ...first } as ItemDetail;
  /** The page's own copy, which it reads now and then. */
  let cached = kept;
  const at = { fate: "answers" as "answers" | "away" | "loses its answer" | "refuses", patches: [] as ItemPatch[] };
  const write = (patch: Partial<ItemDetail>) => (kept = { ...kept, ...patch, revision: kept.revision + 1 });
  vi.spyOn(api, "item").mockImplementation(async () => {
    if (at.fate === "away") throw new Unreachable("Failed to fetch");
    return kept;
  });
  vi.spyOn(api, "updateItem").mockImplementation(async (_, { expectedRevision, ...patch }) => {
    if (at.fate === "away") throw new Unreachable("Failed to fetch");
    if (at.fate === "refuses") throw new ApiError(400, "invalid_argument", "too long");
    if (expectedRevision !== kept.revision) throw new ApiError(409, "conflict", "changed");
    at.patches.push(patch);
    write(patch);
    if (at.fate === "loses its answer") throw new Unreachable("Failed to fetch");
    return kept;
  });
  const cache = { get: () => cached, put: async (now: ItemDetail) => void (cached = now) };
  const shown = () => withChanges(cached, useCardSaves().changes).card;
  return {
    at,
    write,
    kept: () => kept,
    shown,
    read: () => (cached = kept),
    save: (to: Partial<ItemDetail>) => {
      const from = Object.fromEntries(Object.keys(to).map((k) => [k, shown()[k as keyof ItemDetail]]));
      saveCard(kept, { to, from }, cache);
    },
    tick: (line: number) => saveCard(kept, { tick: { seen: shown().details ?? "", line } }, cache),
    settle: (ms = 0) => vi.advanceTimersByTimeAsync(ms),
  };
}
const problems = () => useCardSaves().problems.map(({ text, version }) => ({ text, version }));

describe("changes to a card", () => {
  it("wait for a server that is away, on show whatever is read, and go in order when it is back", async () => {
    const c = card();
    c.at.fate = "away";
    c.save({ title: "Gate" });
    c.save({ details: "- [ ] one\n- [ ] two\n- [ ] three" });
    c.tick(3);
    c.save({ tags: ["a", "b"] });
    c.save({ title: "Garden gate" });
    await c.settle();
    expect(useCardSaves()).toMatchObject({ away: true, problems: [] });
    expect(cardsNow()).toBe("saving");
    // An agent's, in other fields and among the tags, and a tick in the text.
    c.write({ priority: 3, tags: ["a", "agent"], details: "- [x] one\n- [ ] two" });
    c.read();
    const mine = { title: "Garden gate", details: "- [x] one\n- [ ] two\n- [x] three", tags: ["a", "agent", "b"], priority: 3 };
    expect(c.shown()).toMatchObject(mine);
    c.at.fate = "answers";
    await c.settle(1000);
    expect(c.kept()).toMatchObject(mine);
    expect(c.shown()).toEqual(c.kept());
    expect(useCardSaves()).toEqual({ away: false, problems: [], changes: [] });
    expect(cardsNow()).toBe("saved");
  });

  it("are not made twice when the answer was lost", async () => {
    const c = card();
    c.at.fate = "loses its answer";
    c.save({ title: "Gate" });
    c.save({ tags: ["b"] });
    c.tick(1);
    for (let i = 0; i < 5; i++) await c.settle(1000);
    c.at.fate = "answers";
    await c.settle(20_000);
    expect(c.at.patches).toEqual([{ title: "Gate" }, { tags: ["b"] }, { details: "- [x] one\n- [ ] two" }]);
    expect(problems()).toEqual([]);
  });

  it("know details that were saved without an answer, also with a tick made in them since", async () => {
    const c = card();
    c.at.fate = "loses its answer";
    c.save({ details: "Anew\n- [ ] three" });
    await c.settle();
    c.write({ details: "Anew\n- [x] three" });
    c.at.fate = "answers";
    await c.settle(1000);
    expect(c.at.patches).toHaveLength(1);
    expect(c.shown().details).toBe("Anew\n- [x] three");
    expect(useCardSaves()).toEqual({ away: false, problems: [], changes: [] });
  });

  it("do not go over what someone else wrote in the same field: that stays, and the last the user wrote is there to copy", async () => {
    const c = card();
    c.at.fate = "away";
    c.save({ title: "Gate" });
    c.save({ title: "Garden gate" });
    c.tick(1);
    c.save({ details: "Mine" });
    c.save({ priority: 1 });
    c.save({ milestone: "Soon" });
    await c.settle();
    c.write({ title: "Portal", details: "Theirs", priority: 3, milestone: "Later" });
    c.at.fate = "answers";
    await c.settle(1000);
    expect(c.at.patches).toEqual([]);
    expect(c.shown()).toMatchObject({ title: "Portal", details: "Theirs", priority: 3, milestone: "Later" });
    expect(problems()).toEqual([
      { text: "The title was changed to “Portal” elsewhere meanwhile, so yours was not saved.", version: "Garden gate" },
      { text: "The details were rewritten elsewhere meanwhile, so yours were not saved.", version: "Mine" },
      { text: "The priority was set to high elsewhere meanwhile, so your change to low was not saved.", version: null },
      { text: "The milestone was set to Later elsewhere meanwhile, so your change to Soon was not saved.", version: null },
    ]);
    expect(cardsNow()).toBe("lost");
  });

  it("that are refused go back, with the text to copy, and the next is made to what there was", async () => {
    const c = card();
    c.at.fate = "refuses";
    c.save({ title: "Too long" });
    await c.settle();
    expect(problems()).toEqual([{ text: "The title was not saved: too long", version: "Too long" }]);
    expect(c.shown().title).toBe("Door");
    // One made before the refusal was known.
    vi.mocked(api.updateItem).mockImplementationOnce(async () => {
      c.at.fate = "answers";
      throw new ApiError(400, "invalid_argument", "too long");
    });
    c.save({ title: "Too long again" });
    c.save({ title: "Gate" });
    await c.settle();
    expect(c.kept().title).toBe("Gate");
    expect(problems()).toHaveLength(1);
  });

  it("say so when the card was deleted meanwhile", async () => {
    const c = card();
    c.at.fate = "away";
    c.save({ title: "Gate" });
    c.save({ details: "Mine" });
    await c.settle();
    vi.mocked(api.updateItem).mockRejectedValue(new ApiError(404, "not_found", "no such item"));
    await c.settle(1000);
    expect(problems()).toEqual([{ text: "“Door” was deleted before your last change to it was saved.", version: "Gate\n\nMine" }]);
    expect(useCardSaves().changes).toEqual([]);
  });

  /** The first save on its way as the page is left, its answer never seen. */
  const unanswered = (made: boolean) => {
    const answers = vi.mocked(api.updateItem).getMockImplementation()!;
    vi.mocked(api.updateItem).mockImplementationOnce(async (...args) => {
      if (made) await answers(...args);
      return new Promise(() => {});
    });
  };
  const leave = () => window.dispatchEvent(new Event("pagehide"));

  it.each([true, false])("go together when the page is left, at once and without a read (the one on its way made: %s)", async (made) => {
    const c = card();
    unanswered(made);
    c.save({ title: "Gate" });
    c.save({ details: "Mine" });
    c.save({ title: "Door" });
    await c.settle();
    leave();
    // All a page that is gone can do: what it sends in that moment.
    expect(vi.mocked(api.updateItem).mock.calls.slice(1).map(([, patch]) => patch)).toEqual([2, 1].map((expectedRevision) => ({ title: "Door", details: "Mine", expectedRevision })));
    await c.settle();
    expect(api.item).not.toHaveBeenCalled();
    expect(api.updateItem).toHaveBeenCalledTimes(3);
    expect(c.kept()).toMatchObject({ title: "Door", details: "Mine" });
    expect(problems()).toEqual([]);
    await c.settle(1000);
  });

  it("changed back as the page is left are so too when it stays, and that save did not arrive", async () => {
    const c = card();
    unanswered(true);
    c.save({ title: "Gate" });
    c.save({ title: "Door" });
    await c.settle();
    c.at.fate = "away";
    leave();
    await c.settle();
    c.at.fate = "answers";
    await c.settle(2000);
    expect(c.kept().title).toBe("Door");
    expect(useCardSaves()).toMatchObject({ problems: [], changes: [] });
  });

  it("sent together as the page is left are all saved but the one that clashes", async () => {
    const c = card();
    unanswered(false);
    c.save({ title: "Gate" });
    c.save({ priority: 2 });
    c.save({ title: "Garden gate" });
    await c.settle();
    for (const title of ["Portal", "Arch"]) c.write({ title });
    leave();
    await c.settle();
    expect(c.kept()).toMatchObject({ title: "Arch", priority: 2 });
    expect(problems()).toMatchObject([{ version: "Garden gate" }]);
    expect(useCardSaves().changes).toEqual([]);
    await c.settle(1000);
  });
});
