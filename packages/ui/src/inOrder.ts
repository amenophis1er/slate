/** Whether the page is being left (closed, reloaded, gone to another site): what is sent now has to outlive it. */
export let leaving = false;
/** The queues with something in them, told when the page is left. */
const busy = new Set<SaveQueue>();
if (typeof window !== "undefined") {
  let stays: ReturnType<typeof setTimeout> | undefined;
  // The first of the two comes before the browser drops the requests on their way, whose failure would be taken for a
  // refusal; a browser may leave it out, and the page may stay after it (a download).
  for (const type of ["beforeunload", "pagehide"]) {
    // Told first, so that what is still to be saved as the page goes joins what waits before it is sent.
    window.addEventListener(type, () => (leaving = true), true);
    window.addEventListener(type, (e) => {
      // With nobody to take them, the browser asks the user first; they go when the page does.
      if (type === "beforeunload" && [...busy].some((queue) => queue.away)) e.preventDefault();
      else for (const queue of [...busy]) queue.leave();
      clearTimeout(stays);
      // Still here, or back from the browser's cache.
      stays = setTimeout(() => (leaving = false), 1000);
    });
  }
}

/** A write of which it is not known whether it was made: no answer came. */
class NoAnswer extends Error {}
/** The server could not be reached, or went away before it answered: it is stopped, or starting again. */
export class Unreachable extends NoAnswer {}

/** How long after a send that did not reach the server it is sent again; the last goes on until it does. */
export const RETRY_MS = [1000, 2000, 4000, 8000, 15_000];

/** The server is heard of again: what waits for it goes now. */
export function serverBack(): void {
  for (const queue of [...busy]) queue.retry();
}

/** How long a send may take: well over what a slow machine needs, and an end to what is never answered. */
export const ANSWER_LIMIT_MS = 30_000;

/**
 * Sends a write, to be given up when the signal says so. `behind`: sent as the page is left, with one before it whose
 * answer is not known.
 */
type Send<T> = (signal: AbortSignal, behind: boolean) => Promise<T>;

interface Options {
  /** Asked when its turn comes: whether it is not to be sent after all. */
  dropped?: () => boolean;
}

interface Waiting {
  /** Its place in the order asked for. */
  n: number;
  /** Changes to what the writes before it made; without them it is the whole of the thing, whatever came before. */
  ops: unknown[] | null;
  send: (signal: AbortSignal, behind: boolean, ops: unknown[]) => Promise<unknown>;
  dropped: () => boolean;
  newest: boolean;
  /** Sent as the page is left, and failed as every request of a page going away does: it may have arrived. */
  left: boolean;
  sent: Promise<unknown>;
  resolve: (answer: unknown) => void;
  reject: (err: unknown) => void;
}

/**
 * Writes sent one at a time, in the order they were asked for. The browser puts requests made together on connections of
 * their own, so the server may read a later one first; what depends on the write before it goes through here. One that
 * fails does not stop those after it, and one not answered in time fails. A write that was not needed any more gives null.
 *
 * One that does not reach the server has not failed: it goes back to the head of the line, and is sent again, alone, until
 * there is an answer. It may have been made all the same, so its `send` has to see to it that it is not made twice.
 *
 * When the page is left no answer comes any more, and sent together the waiting ones could arrive in any order: they go
 * as one write. The one already on its way cannot be taken back, only cut short if it has not reached the server.
 */
export class SaveQueue {
  private waiting: Waiting[] = [];
  private running = new Set<{ cut: () => void }>();
  private asked = 0;
  /** Until the next try, after one that did not reach the server. */
  private pause: ReturnType<typeof setTimeout> | null = null;
  private tries = 0;
  /** The server went away with something to save, and not all of it is saved yet. */
  away = false;

  /** `idle` is told when nothing waits and nothing is on its way; `awayIs`, when `away` changes. */
  constructor(
    private readonly idle: () => void = () => {},
    private readonly awayIs: (away: boolean) => void = () => {},
  ) {}

  get busy(): boolean {
    return this.waiting.length > 0 || this.running.size > 0;
  }

  /** A write of the whole thing. With `newest`, it takes the place of one like it that still waits. */
  whole<T>(send: Send<T>, options: Options & { newest?: boolean } = {}): Promise<T | null> {
    const last = this.waiting.at(-1);
    if (options.newest && last?.newest) {
      last.send = send;
      return last.sent as Promise<T | null>;
    }
    return this.add(null, send, options);
  }

  /** A write of changes, which may be sent together with those next to it: `send` is given all of them, in order. */
  ops<T, O>(ops: O[], send: (ops: O[], signal: AbortSignal) => Promise<T>, options: Options = {}): Promise<T | null> {
    return this.add(ops, (signal, _behind, all) => send(all as O[], signal), options);
  }

  private add<T>(ops: unknown[] | null, send: Waiting["send"], options: Options & { newest?: boolean }): Promise<T | null> {
    const { promise, resolve, reject } = withResolvers();
    this.waiting.push({ n: ++this.asked, ops, send, dropped: options.dropped ?? (() => false), newest: options.newest ?? false, left: false, sent: promise, resolve, reject });
    busy.add(this);
    this.next();
    return promise as Promise<T | null>;
  }

  /** Tries again now, when it waits to. */
  retry(): void {
    if (this.pause === null) return;
    clearTimeout(this.pause);
    this.pause = null;
    this.next();
  }

  private next(): void {
    if (this.pause !== null) return;
    while (this.running.size === 0 && this.waiting.length > 0) {
      const save = this.waiting.shift()!;
      if (save.dropped()) save.resolve(null);
      else this.start([save], false);
    }
    if (this.busy) return;
    busy.delete(this);
    this.setAway(false);
    this.idle();
  }

  private setAway(away: boolean): void {
    if (this.away === away) return;
    this.away = away;
    this.awayIs(away);
  }

  /** Puts what did not reach the server back in its place, to be sent again as the one write it was. */
  private again(saves: Waiting[]): void {
    const last = saves.at(-1)!;
    const save: Waiting = {
      ...last,
      ops: last.ops && saves.flatMap((s) => s.ops ?? []),
      left: leaving,
      resolve: (answer) => saves.forEach((s) => s.resolve(answer)),
      reject: (err) => saves.forEach((s) => s.reject(err)),
    };
    const after = this.waiting.findIndex((s) => s.n > save.n);
    this.waiting.splice(after < 0 ? this.waiting.length : after, 0, save);
    this.setAway(true);
    this.pause ??= setTimeout(() => this.retry(), RETRY_MS[Math.min(this.tries++, RETRY_MS.length - 1)]);
  }

  /** Sends the last of `saves` for all of them, with the ops of all. */
  private start(saves: Waiting[], behind: boolean): void {
    const giveUp = new AbortController();
    let cut = false;
    const run = {
      cut: () => {
        cut = true;
        for (const save of saves) save.resolve(null);
        giveUp.abort(new Error("a later save took its place"));
      },
    };
    this.running.add(run);
    const last = saves.at(-1)!;
    withLimit(giveUp, () => last.send(giveUp.signal, behind, saves.flatMap((s) => s.ops ?? [])))
      .then(
        (answer) => {
          this.tries = 0;
          for (const save of saves) save.resolve(answer);
        },
        (err: unknown) => {
          if (!cut && (err instanceof Unreachable || (this.away && err instanceof NoAnswer))) return this.again(saves);
          this.tries = 0;
          for (const save of saves) save.reject(err);
        },
      )
      // Who waits for the answer hears it first (in the first `then`, both ways): it may say the next is to be dropped.
      .then(() => {
        this.running.delete(run);
        this.next();
      });
  }

  leave(): void {
    // Gone already with the first of the two events: again only if the page stays.
    if (this.waiting.length > 0 && this.waiting.every((s) => s.left)) return;
    if (this.pause !== null) clearTimeout(this.pause);
    this.pause = null;
    const saves = this.waiting.filter((s) => {
      if (!s.dropped()) return true;
      s.resolve(null);
      return false;
    });
    this.waiting = [];
    // A whole one holds all before it; ops after it are to be made to it.
    const whole = saves.findLastIndex((s) => s.ops === null) + 1;
    if (whole > 0) {
      const behind = this.running.size > 0;
      // An earlier one arriving after it would bring the old content back.
      for (const run of [...this.running]) run.cut();
      this.start(saves.slice(0, whole), behind);
    }
    if (saves.length > whole) this.start(saves.slice(whole), true);
    this.next();
  }
}

function withResolvers() {
  let resolve!: (answer: unknown) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<unknown>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** One never answered would hold those behind it for good, without a word: past the limit it fails like one refused. */
function withLimit<T>(giveUp: AbortController, send: () => Promise<T>): Promise<T> {
  const timer = setTimeout(() => giveUp.abort(new NoAnswer(`slate did not answer within ${ANSWER_LIMIT_MS / 1000} seconds, so your last change may not be saved.`)), ANSWER_LIMIT_MS);
  const late = new Promise<never>((_, reject) => giveUp.signal.addEventListener("abort", () => reject(giveUp.signal.reason)));
  return Promise.race([send(), late]).finally(() => clearTimeout(timer));
}
