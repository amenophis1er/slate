import { expect, it } from "vitest";
import { duration } from "../src/duration.js";

it("says a time in the largest unit that tells it, and never sixty minutes", () => {
  const [m, h, d] = [60_000, 3_600_000, 86_400_000];
  const said = [30_000, m, 59.4 * m, 59.6 * m, 47 * h, 48 * h, 3.52 * d, 9.96 * d, 23.4 * d, 119 * d, 122 * d].map(duration);
  expect(said).toEqual(["under a minute", "1 min", "59 min", "1 h", "47 h", "2 days", "3.5 days", "10 days", "23 days", "119 days", "4 months"]);
});
