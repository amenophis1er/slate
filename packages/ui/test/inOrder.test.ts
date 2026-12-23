// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANSWER_LIMIT_MS, leaving, SaveQueue } from "../src/inOrder";

afterEach(() => vi.useRealTimers());
const never = () => new Promise<never>(() => {});

describe("SaveQueue", () => {
  it("starts a save only once the one before it has ended, failed or not, and tells when it is idle", async () => {
    const idle = vi.fn();
    const queue = new SaveQueue(idle);
    const log: string[] = [];
    let fail!: (err: Error) => void;
    const first = queue.whole(() => {
      log.push("first sent");
      return new Promise<void>((_, reject) => (fail = reject));
    });
    const second = queue.whole(async () => {
      log.push("second sent");
      return 2;
    });
    await new Promise((r) => setTimeout(r));
    expect(log).toEqual(["first sent"]);
    fail(new Error("refused"));
    await expect(first).rejects.toThrow("refused");
    expect(await second).toBe(2);
    expect(log).toEqual(["first sent", "second sent"]);
    await new Promise((r) => setTimeout(r));
    expect(idle).toHaveBeenCalledTimes(1);
    expect(queue.busy).toBe(false);
  });

  it("asks whether a save is to be dropped after its failed predecessor was heard of", async () => {
    const queue = new SaveQueue();
    let refused = false;
    void queue.ops([1], () => Promise.reject(new Error("no"))).then(null, () => (refused = true));
    const send = vi.fn(async () => "sent");
    expect(await queue.ops([2], send, { dropped: () => refused })).toBe(null);
    expect(send).not.toHaveBeenCalled();
  });

  it("sends only the newest of those waiting, when each carries the whole", async () => {
    const queue = new SaveQueue();
    const log: string[] = [];
    let answer!: () => void;
    const one = queue.whole(() => new Promise<string>((resolve) => (answer = () => resolve("one"))), { newest: true });
    const waiting = ["two", "three"].map((name) =>
      queue.whole(
        async () => {
          log.push(name);
          return name;
        },
        { newest: true },
      ),
    );
    answer();
    expect(await Promise.all([one, ...waiting])).toEqual(["one", "three", "three"]);
    expect(log).toEqual(["three"]);
  });

  it("gives up on a save never answered, and goes on with the next", async () => {
    vi.useFakeTimers();
    const queue = new SaveQueue();
    let given!: AbortSignal;
    const first = queue.whole((signal) => {
      given = signal;
      return never();
    });
    const failed = expect(first).rejects.toThrow("slate did not answer within 30 seconds");
    let sent = false;
    const second = queue.whole(async () => void (sent = true));
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1);
    expect(sent).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await failed;
    await second;
    expect(given.aborted).toBe(true);
    expect(sent).toBe(true);
  });

  it("sends what waits as one save when the page is left, and waits again when it stays after all", async () => {
    vi.useFakeTimers();
    const queue = new SaveQueue();
    const sent: unknown[] = [];
    let answer!: () => void;
    const send = (ops: number[]) => {
      sent.push(ops);
      return new Promise<string>((resolve) => (answer = () => resolve(`saved ${ops.join()}`)));
    };
    void queue.ops([1], send);
    const waiting = [queue.ops([2, 3], send), queue.ops([4], send)];
    const last = () => void waiting.push(queue.ops([5], send));
    // Something saved because the page goes is part of it.
    window.addEventListener("beforeunload", last, { capture: true, once: true });
    window.dispatchEvent(new Event("beforeunload"));
    window.dispatchEvent(new Event("pagehide"));
    expect(leaving).toBe(true);
    expect(sent).toEqual([[1], [2, 3, 4, 5]]);
    answer();
    expect(await Promise.all(waiting)).toEqual(["saved 2,3,4,5", "saved 2,3,4,5", "saved 2,3,4,5"]);
    void queue.ops([6], send);
    await vi.advanceTimersByTimeAsync(1000);
    expect(leaving).toBe(false);
    expect(sent).toHaveLength(2);
  });

  it("leaves with the newest whole save, and cuts short the one before it", async () => {
    const queue = new SaveQueue();
    let first!: AbortSignal;
    const one = queue.whole((signal) => {
      first = signal;
      return never();
    });
    const log: string[] = [];
    const save = (name: string) => async (_: AbortSignal, behind: boolean) => {
      log.push(`${name} ${behind}`);
      return name;
    };
    const two = queue.whole(save("two"));
    const three = queue.whole(save("three"));
    window.dispatchEvent(new Event("pagehide"));
    expect(await Promise.all([one, two, three])).toEqual([null, "three", "three"]);
    expect(first.aborted).toBe(true);
    expect(log).toEqual(["three true"]);
  });
});
