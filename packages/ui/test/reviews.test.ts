import { describe, expect, it } from "vitest";
import type { Review, ReviewList } from "../src/api";
import { coverage, isOpen } from "../src/reviews";

const review = (extra: Partial<Review>): Review => ({ current: true, state: "filed", verdict: "clear", findings: [], ...extra }) as Review;
const list = (reviews: Review[], openFindings = 0, fromBranch = true): ReviewList => ({ item: { id: "i", key: "A-1", title: "x" }, latest: { commit: "abcdef0123", branch: "slate/x", fromBranch }, openFindings, reviews });

describe("reviews of an item", () => {
  it("says what the latest commit's reviews come to", () => {
    expect(coverage(list([review({}), review({}), review({ verdict: "changes" }), review({ verdict: null, state: "writing" })], 1))).toBe(
      "The latest commit, abcdef0 of slate/x, is reviewed: 2 say clear, 1 asks for changes, 1 under way. 1 finding is open.",
    );
    expect(coverage(list([review({ current: false })], 2, false))).toBe("The latest commit, abcdef0, has no review yet. 2 findings are open.");
  });

  it("opens a review while there is something to do in it", () => {
    const finding = (state: string) => review({ findings: [{ key: "A-R1.1", state } as Review["findings"][number]] });
    expect([isOpen(review({}), {}), isOpen(finding("open"), {}), isOpen(finding("fixed"), {}), isOpen(finding("fixed"), { "A-R1.1": "" })]).toEqual([false, true, false, true]);
  });
});
