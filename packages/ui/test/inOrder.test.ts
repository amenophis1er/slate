// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANSWER_LIMIT_MS, leaving, SaveQueue, serverBack, Unreachable } from "../src/inOrder";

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

describe("SaveQueue, with the server away", () => {
  /** A server that can be stopped: what is sent to it, and when. */
  const server = () => {
    const at = { up: false, sent: [] as unknown[] };
    const send = async (what: unknown) => {
      at.sent.push(what);
      if (!at.up) throw new Unreachable("Failed to fetch");
      return what;
    };
    return { at, send };
  };

  it("sends the first again, less and less often, with the rest behind it, until the server is back", async () => {
    vi.useFakeTimers();
    const { at, send } = server();
    const told: string[] = [];
    const queue = new SaveQueue(() => told.push("idle"), (away) => told.push(`away ${away}`));
    const saves = [1, 2, 3].map((n) => queue.whole(() => send(n)));
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.away).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    // At 0, 1, 3, 7, 15, 30, 45 and 60 seconds.
    expect(at.sent).toEqual(Array(8).fill(1));
    // A new one is no reason to knock.
    saves.push(queue.whole(() => send(4)));
    expect(at.sent).toHaveLength(8);
    at.up = true;
    at.sent = [];
    serverBack();
    expect(await Promise.all(saves)).toEqual([1, 2, 3, 4]);
    expect(at.sent).toEqual([1, 2, 3, 4]);
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toEqual(["away true", "away false", "idle"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(at.sent).toHaveLength(4);
  });

  it("fails one the server refuses when it is back, and goes on", async () => {
    vi.useFakeTimers();
    const { at, send } = server();
    const queue = new SaveQueue();
    const one = queue.whole(async () => {
      await send(1);
      throw new Error("refused");
    });
    const failed = expect(one).rejects.toThrow("refused");
    const two = queue.whole(() => send(2));
    await vi.advanceTimersByTimeAsync(0);
    at.up = true;
    await vi.advanceTimersByTimeAsync(1000);
    await failed;
    expect(await two).toBe(2);
    expect(queue.away).toBe(false);
  });

  it("keeps what the page's going away failed for when it stays, and does not send it twice on the way out", async () => {
    vi.useFakeTimers();
    const { at, send } = server();
    const queue = new SaveQueue();
    let end!: (answer: unknown) => void;
    void queue.ops([0], () => new Promise((resolve) => (end = resolve)));
    const saves = [queue.ops([1], send), queue.ops([2], send)];
    window.dispatchEvent(new Event("beforeunload"));
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(at.sent).toEqual([[1, 2]]);
    at.up = true;
    // Still here: it goes once the one before it has ended, as the one write it was.
    await vi.advanceTimersByTimeAsync(5000);
    expect(at.sent).toHaveLength(1);
    end("saved");
    expect(await Promise.all(saves)).toEqual([[1, 2], [1, 2]]);
    expect(at.sent).toEqual([[1, 2], [1, 2]]);
  });

  it("asks before the page is left while it holds what the server did not take, and sends it when it goes", async () => {
    vi.useFakeTimers();
    const { at, send } = server();
    const queue = new SaveQueue();
    const saves = [queue.ops([1], send), queue.ops([2], send)];
    await vi.advanceTimersByTimeAsync(0);
    const asked = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(asked);
    expect(asked.defaultPrevented).toBe(true);
    expect(at.sent).toEqual([[1]]);
    at.up = true;
    window.dispatchEvent(new Event("pagehide"));
    expect(await Promise.all(saves)).toEqual([[1, 2], [1, 2]]);
    const free = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(free);
    expect(free.defaultPrevented).toBe(false);
  });
});
