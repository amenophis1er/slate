import { describe, expect, it } from "vitest";
import { inOrder } from "../src/inOrder";

describe("inOrder", () => {
  it("starts a send only once the one before it has ended, failed or not", async () => {
    const send = inOrder();
    const log: string[] = [];
    let fail!: (err: Error) => void;
    const first = send(() => {
      log.push("first sent");
      return new Promise<void>((_, reject) => (fail = reject));
    });
    const second = send(async () => {
      log.push("second sent");
      return 2;
    });
    await new Promise((r) => setTimeout(r));
    expect(log).toEqual(["first sent"]);
    fail(new Error("refused"));
    await expect(first).rejects.toThrow("refused");
    expect(await second).toBe(2);
    expect(log).toEqual(["first sent", "second sent"]);
  });
});
