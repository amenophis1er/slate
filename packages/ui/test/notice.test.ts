import { expect, it } from "vitest";
import { toldAgain, wordsOf } from "../src/notice";

it("a notice counts what happens again while it is on show, once for each error", () => {
  const first = new Error();
  const once = toldAgain(null, "disk full", first);
  expect(wordsOf(once)).toBe("disk full");
  expect(toldAgain(once, "disk full", first)).toBe(once);
  const twice = toldAgain(once, "disk full", new Error());
  expect(wordsOf(twice)).toBe("disk full. This happened 2 times.");
  expect(wordsOf(toldAgain(twice, "disk full", new Error()))).toBe("disk full. This happened 3 times.");
  // Another that begins with the same words is another.
  expect(wordsOf(toldAgain(toldAgain(null, "there is no row 60", 1), "there is no row 6", 2))).toBe("there is no row 6");
  expect(wordsOf(toldAgain(toldAgain(null, "", 1), "", 2))).toBe("");
});
