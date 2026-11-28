import { describe, expect, it } from "vitest";
import { codeOf, setup } from "./helpers.js";

/** A clock the test moves by hand. */
function clock(start = "2026-11-28T12:00:00.000Z") {
  let t = Date.parse(start);
  return { now: () => new Date(t).toISOString(), advance: (minutes: number) => (t += minutes * 60_000) };
}

describe("item claims", () => {
  it("claims, renews, refuses another claimant, and expires", () => {
    const time = clock();
    const { services, add } = setup({ now: time.now });
    const item = add("work");
    const claimed = services.items.claim({ id: item.id, by: "/repo/wt-a", minutes: 30 });
    expect(claimed.claim).toEqual({ by: "/repo/wt-a", until: "2026-11-28T12:30:00.000Z" });
    expect(claimed.revision).toBe(item.revision);
    expect(codeOf(() => services.items.claim({ id: item.id, by: "/repo/wt-b" }))).toBe("claimed");
    expect(services.items.claim({ id: item.key!, by: "/repo/wt-a", minutes: 60 }).claim?.until).toBe("2026-11-28T13:00:00.000Z");
    time.advance(61);
    expect(services.items.get(item.id).claim).toBeNull();
    expect(services.items.claim({ id: item.id, by: "/repo/wt-b" }).claim?.by).toBe("/repo/wt-b");
  });

  it("releases only for the holder unless forced; force takes a claim over", () => {
    const { services, add } = setup();
    const item = add("work");
    services.items.claim({ id: item.id, by: "a" });
    expect(codeOf(() => services.items.release({ id: item.id, by: "b" }))).toBe("claimed");
    expect(services.items.claim({ id: item.id, by: "b", force: true }).claim?.by).toBe("b");
    expect(services.items.release({ id: item.id, by: "b" }).claim).toBeNull();
    expect(services.items.release({ id: item.id }).claim).toBeNull();
    services.items.claim({ id: item.id, by: "c" });
    expect(services.items.release({ id: item.id, by: "x", force: true }).claim).toBeNull();
  });

  it("get_next skips others' claims, keeps your own, and shows claims on the board", () => {
    const time = clock();
    const { services, project, add } = setup({ now: time.now });
    const first = add("first", { status: "in_motion" });
    const second = add("second", { status: "in_motion" });
    services.items.claim({ id: first.id, by: "wt-a" });
    expect(services.items.next(project.id)).toMatchObject({ item: { id: second.id }, skippedClaimed: 1 });
    expect(services.items.next(project.id, { claimant: "wt-a" })).toMatchObject({ item: { id: first.id }, skippedClaimed: 0 });
    expect(services.items.next(project.id, { claimant: "wt-b" })).toMatchObject({ item: { id: second.id }, skippedClaimed: 1 });
    const card = services.items.board({ projectId: project.id }).columns.flatMap((c) => c.items).find((i) => i.id === first.id)!;
    expect(card.claim).toMatchObject({ by: "wt-a" });
    time.advance(24 * 60);
    expect(services.items.next(project.id)).toMatchObject({ item: { id: first.id }, skippedClaimed: 0 });
  });
});
