import { useEffect, useSyncExternalStore } from "react";
import { type Artifact, api, ApiError, type Sheet, type SheetOp } from "./api";
import { SaveQueue } from "./inOrder";
import { type Told, toldAgain, wordsOf } from "./notice";
import { readSheet, withOps } from "./sheet";

/** What an artifact's page shows of its saves. */
interface Shown {
  /**
   * The sheet the user edits: with the edits the server has not answered yet, so a cell shows what was typed at once; and
   * as it was when they began to type in a cell, which stays under the cursor until they are done.
   */
  sheet: Sheet | null;
  /**
   * A web page, a document whose tasks are ticked, or a drawing, as the user has it while a save of it is not answered
   * yet: the answers to earlier saves, and reads begun before the last, still tell of it as it was. When the last save
   * failed it stays, for the next to save too, as long as the artifact is at the revision it was `unsavedAt`.
   */
  text: { kind: Artifact["kind"]; content: string; unsavedAt?: number } | null;
  /** The content of a design's frames edited here, by frame, while a change to the board is not answered yet. */
  frames: Record<string, string>;
  /** Which of them are chosen, for those a choice not answered yet changes. */
  chosen: Record<string, boolean>;
  /** What went wrong, for the user. */
  error: string | null;
  /** With an error: the user's version of what was not saved, when nothing else holds it. */
  lost: string | null;
  /** The ticks that were not made, as their task is gone, until that is dismissed. */
  ticksGone: Told[];
  /** What someone else wrote, while the server was away or just before the user's save, which the user's version was then saved over. */
  over: (Pick<Artifact, "revision" | "author"> & { away: boolean }) | null;
  /** The cells of a sheet the user's edits went over someone else's value in, until that is dismissed. */
  overCells: NonNullable<Artifact["over"]>;
  /** The server does not answer, and what was changed here waits for it. */
  away: boolean;
}

/** What an artifact had become when it refused a write; null when that is not what `err` says. */
export function became(err: unknown): Artifact | null {
  return err instanceof ApiError && err.code === "conflict" ? ((err.data as { artifact?: Artifact } | undefined)?.artifact ?? null) : null;
}

/** A write of an artifact, as `ArtifactSaves.write` sends it: of the whole content, or of `ops`. */
interface Write<Op = unknown> {
  /** Its number, as `begin` gave it. */
  n: number;
  /** It writes the title too; without this, `made` is of the content alone. */
  titled?: true;
  ops?: Op[];
  /** Sends it, against a revision if one is given; with `ops`, those still to be made. */
  send: (expectedRevision: number | undefined, ops: Op[]) => Promise<Artifact>;
  /** Whether `now` is what it makes of the revision before it. */
  made: (now: Artifact, before: Artifact, ops: Op[]) => boolean;
  /**
   * What is to be done when someone else wrote `now` since `base`: it goes over that, which is said; or beside it, as
   * what they changed is something else; or it is refused. Over it when left out.
   */
  clash?: (now: Artifact, base: Artifact, ops: Op[]) => "over" | "beside" | "refused";
  /** Whether making an op twice adds something twice; when left out, none does. */
  adds?: (op: Op) => boolean;
}
interface Sent {
  write: Write;
  ops: unknown[];
}
const alike = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((op, i) => op === b[i]);
const same = (a: Sent, b: Sent) => a.write === b.write || (a.ops.length > 0 && alike(a.ops, b.ops));
/** `ops` without the ones they begin with that are `made`. */
const after = (made: unknown[], ops: unknown[]) => (alike(made, ops.slice(0, made.length)) ? ops.slice(made.length) : ops);

/** Changes that waited for an artifact that was deleted meanwhile, whose page is gone: told wherever the user is. */
export interface GoneSaves {
  id: string;
  title: string;
  /** What the user had, to copy. */
  version: string | null;
}
let gone: GoneSaves[] = [];
const goneListeners = new Set<() => void>();
const setGone = (next: GoneSaves[]) => {
  gone = next;
  for (const listener of goneListeners) listener();
};
export function useGoneSaves(): { gone: GoneSaves[]; dismiss: (id: string) => void } {
  const current = useSyncExternalStore(
    (listener) => {
      goneListeners.add(listener);
      return () => void goneListeners.delete(listener);
    },
    () => gone,
  );
  return { gone: current, dismiss: (id) => setGone(gone.filter((g) => g.id !== id)) };
}

/** An op on a sheet, and what tells the server it is the same one when it is sent again. */
export interface SheetEdit {
  op: SheetOp;
  id: string;
}
const page = Math.random().toString(36).slice(2);
let edits = 0;
/** The most ops one request takes. */
const MAX_OPS = 2000;

/**
 * The changes an artifact's page saves: one queue whatever the change, so that nothing passes another, and what to show
 * meanwhile. Kept by artifact rather than by page on show: a user who leaves the artifact and comes back while its saves
 * wait goes on with the same queue, and sees what they had made.
 */
class ArtifactSaves {
  readonly queue = new SaveQueue(
    () => this.prune(),
    (away) => this.set({ away }),
  );
  /** The artifact as the server last answered here, or as it was served when these saves began: what the next is made to. */
  base: Artifact | null = null;
  /** The writes sent since then of which it is not known whether they were made. */
  private unsure: Sent[] = [];
  /** The first ops of those sent now that `base` holds already. */
  private done: unknown[] = [];
  /**
   * The last revision this page made: only with that one is the next step of a run kept as one. Another may be the
   * user's too, from another tab, and is to stay in the history.
   */
  made = 0;
  /** The number of the last save asked for. */
  asked = 0;
  /**
   * The last revision known to hold only what this page showed and sent, and the save that made it; and whether `base` is
   * such a one: an answer to changes of a sheet or a board may bring what an agent wrote before them.
   */
  private own = { revision: 0, n: 0, base: true };
  /** Those of a text written in the editor: they hold what no other text does. */
  readonly texts = new Set<number>();
  /** The artifact is no more. */
  gone = false;
  /** The edits not answered yet, by what they are made to. */
  sheetRun = {
    unanswered: 0,
    refused: false,
    /** A cell or a column's name is being typed. */
    held: false,
    /** What `edits` number rows and columns on, each with those before it made. */
    base: null as Artifact | null,
    /** How the sheet they were made to differs from `base`, where others wrote. */
    view: undefined as Artifact["view"],
    edits: [] as SheetEdit[],
  };
  frameRun = { unanswered: 0, unsaved: {} as Record<string, string> };
  /**
   * With the revision the last answered save made, whether the last one failed, and the texts sent of which it is not
   * known whether they were saved. `moved`: it was rewritten since the ticks of this run were made.
   */
  textRun = { unanswered: 0, revision: 0, failed: false, unsure: [] as string[], moved: false };
  /** How many saves were refused because of what the artifact had become: each takes those waiting behind it along. */
  refusals = 0;
  /** The error on show is of a save that a later one can make good. */
  saveFailed = false;
  /** What the error on show tells, when that can happen again. */
  private told: Told | null = null;

  shown: Shown = { sheet: null, text: null, frames: {}, chosen: {}, error: null, lost: null, ticksGone: [], over: null, overCells: [], away: false };
  private listeners = new Set<() => void>();
  constructor(private readonly id: string) {}
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly current = () => this.shown;
  set(change: Partial<Shown>): void {
    if ("error" in change) Object.assign(this, { saveFailed: false, told: null });
    this.shown = { ...this.shown, ...("error" in change ? { lost: null } : {}), ...change };
    for (const listener of this.listeners) listener();
    this.prune();
  }

  /** The user's version went over what someone else wrote. */
  wroteOver({ revision, author }: Artifact): void {
    this.set({ over: { revision, author, away: this.queue.away } });
  }
  /** Says what went wrong, and how many times while it is on show. */
  tell(text: string, cause: unknown): void {
    const told = toldAgain(this.told, text, cause);
    if (told === this.told) return;
    this.set({ error: wordsOf(told) });
    this.told = told;
  }
  /** Says more of the error on show. */
  tellMore(text: string): void {
    const { told } = this;
    this.set({ error: `${this.shown.error?.replace(/[.\s]*$/, "")}. ${text}`, lost: this.shown.lost });
    this.told = told;
  }
  /** A tick was not made, as its task is gone: told beside the others, until that is dismissed. */
  tickGone(text: string, cause: unknown): void {
    const { ticksGone } = this.shown;
    const said = ticksGone.find((t) => t.text === text);
    const told = toldAgain(said, text, cause);
    this.set({ ticksGone: said ? ticksGone.map((t) => (t === said ? told : t)) : [...ticksGone, told] });
  }
  /** What is said of a save goes, unless it has the user's version of what was not saved: that stays until it is dismissed. */
  quiet(): void {
    if (this.shown.lost === null) this.set({ error: null });
  }
  /** Before a save is asked for: `served` is the artifact on show. Gives the save its number. */
  begin(served: Artifact | undefined): number {
    if (!this.queue.busy) {
      // Of one given up on, whose answer never came, it is known by now.
      const by = served && this.maker(served);
      if (by) this.own = { revision: served.revision, n: by.write.n, base: true };
      this.next(served ?? null);
      this.own.base = true;
    }
    return ++this.asked;
  }
  /** The answer to save `n`: of the `whole`, or of changes to what there was. */
  answered(now: Artifact, whole: boolean, n: number): void {
    this.made = now.revision;
    this.own.base = whole || (this.own.base && now.revision <= (this.base?.revision ?? 0) + 1);
    if (this.own.base) Object.assign(this.own, { revision: now.revision, n });
    this.next(now);
  }
  /** What is to be saved next is made to `now`. */
  private next(now: Artifact | null): void {
    this.base = now;
    this.unsure = [];
    this.done = [];
  }
  /** What is to be saved next is made to `now`, which someone else wrote. */
  rebased(now: Artifact): void {
    this.next(now);
    if (this.own.revision === now.revision) this.own.revision = 0;
    this.own.base = false;
  }
  /** Before a write that does not go through `write` is sent, to know it by if its answer does not come. */
  sending(write: Pick<Write, "n" | "made" | "titled" | "ops">): void {
    if (!this.unsure.some((s) => s.write.n === write.n)) this.unsure = [...this.unsure, { write: { ...write, send: () => Promise.reject(new Error("not sent here")) }, ops: [] }];
  }
  /**
   * Whether an artifact the page has read is of its own saves alone, and the last of them one of `held`: the answer to
   * one, or what one on its way, or whose answer did not come, makes. If not, someone else wrote, in another tab of the
   * user's too.
   */
  ours(now: Artifact, held: (n: number) => boolean = () => true): boolean {
    return (now.revision === this.own.revision && held(this.own.n)) || this.unanswered(now, held);
  }
  /** Whether it is what a save of `held` without an answer makes. */
  unanswered(now: Artifact, held: (n: number) => boolean = () => true): boolean {
    const by = this.maker(now);
    return by !== undefined && held(by.write.n);
  }
  private maker(now: Artifact): Sent | undefined {
    const { base } = this;
    if (!base || now.author !== "user" || now.revision <= base.revision) return undefined;
    // Changes made to what someone else wrote after `base` leave that in it.
    const alone = this.own.base && now.revision === base.revision + 1;
    return this.unsure.findLast(({ write, ops }) => (alone || !write.ops) && (write.titled || now.title === base.title) && write.made(now, base, ops));
  }

  /**
   * Sends a write the page makes by itself. While the server goes away and comes back, any may have been made without its
   * answer, and someone else may have written meanwhile. So each then goes against the revision it was made to: it is
   * never made twice, and what someone else wrote is told of and stays in the history.
   */
  async write<Op>(what: Write<Op>): Promise<Artifact> {
    const write = what as unknown as Write;
    const { base, unsure } = this;
    const sent = { write, ops: after(this.done, write.ops ?? []) };
    // Sent once more, it is the same one still.
    if (!unsure.some((s) => same(s, sent))) this.unsure = [...unsure, sent];
    const written = this.queue.away && base ? await this.against(sent, base, unsure) : await write.send(undefined, sent.ops);
    this.answered(written, !write.ops, write.n);
    return written;
  }

  /** Sends a write against `base`; `before` were sent since without an answer. */
  private async against(sent: Sent, base: Artifact, before: Sent[]): Promise<Artifact> {
    const { write } = sent;
    let to = base.revision;
    let over: Artifact | null = null;
    for (let tries = 1; ; tries++) {
      try {
        const written = await write.send(to, sent.ops);
        if (over) this.wroteOver(over);
        return written;
      } catch (err) {
        if (!became(err) || tries === 10) throw err;
        const now = await api.artifact(this.id);
        if (now.kind !== base.kind) throw err;
        const landed = before.length > 0 ? await this.landed(before, base, now) : null;
        if (landed === "unknown") {
          if (sent.ops.some((op) => write.adds?.(op) && before.some((s) => s.ops.includes(op)))) {
            this.rebased(now);
            throw new Error("Too much was written since slate stopped answering to tell whether your last change was saved. It is not certain, so it was not made again.");
          }
        } else if (landed) {
          if (same(landed.sent, sent)) {
            // Saved over someone else's already, by a send whose answer was lost.
            const { before: under } = landed;
            if (under && under.revision > base.revision && (write.clash?.(under, base, sent.ops) ?? "over") === "over") this.wroteOver(under);
            return landed.at;
          }
          // It is made to that one, also if it has to be sent once more: without what is in it already.
          const done = write.ops ? [...this.done, ...landed.sent.ops] : [];
          base = landed.at;
          sent = { write, ops: after(landed.sent.ops, sent.ops) };
          before = [];
          this.answered(base, !write.ops, landed.sent.write.n);
          this.done = done;
          this.unsure = [sent];
        }
        to = now.revision;
        const clash = to === base.revision ? "beside" : (write.clash?.(now, base, sent.ops) ?? "over");
        if (clash === "refused") throw err;
        over = clash === "over" ? now : null;
      }
    }
  }

  /**
   * The revision since `base` that one of those `sent` without an answer made, if one did: what it makes of the one
   * before. Unknown when none is found and the history does not reach back to `base`.
   */
  private async landed(sent: Sent[], base: Artifact, now: Artifact): Promise<{ sent: Sent; at: Artifact; before: Artifact | null } | "unknown" | null> {
    const read = async (revision: number) => {
      if (revision === base.revision) return base;
      if (revision === now.revision) return now;
      return api.artifact(this.id, revision).catch((err: unknown) => {
        // No longer kept.
        if (err instanceof ApiError) return null;
        throw err;
      });
    };
    const kept = await api.artifactRevisions(this.id);
    const since = kept.filter((r) => r.revision > base.revision && r.revision <= now.revision && r.author === "user");
    for (const { revision } of since.reverse()) {
      const [at, before] = [await read(revision), await read(revision - 1)];
      const found = at && sent.findLast((s) => (before || !s.write.ops) && s.write.made(at, before ?? at, s.ops));
      if (found) return { sent: found, at, before };
    }
    // The steps of a run leave gaps, but never take the first revision: with none so old, the oldest were dropped.
    return kept.some((r) => r.revision <= base.revision) ? null : "unknown";
  }

  /** The artifact is deleted: what waited for it is told where the user is, with their `version` to copy. */
  deleted(title: string, version: string | null): void {
    this.gone = true;
    this.refusals++;
    this.set({ error: null, ticksGone: [] });
    setGone([...gone.filter((g) => g.id !== this.id), { id: this.id, title, version }]);
  }

  /** Before the user edits a sheet: `served` is the artifact on show, unless edits to it still wait. */
  beginSheet(served: Artifact | undefined): void {
    const run = this.sheetRun;
    if (run.unanswered === 0 && !run.held) Object.assign(run, { base: served ?? null, view: undefined, edits: [], refused: false });
  }
  /** Shows the sheet as the server has it, once nothing the user does is made to the one on show. */
  endSheet(): void {
    const run = this.sheetRun;
    if (run.unanswered > 0 || run.held) return;
    Object.assign(run, { base: null, view: undefined, edits: [], refused: false });
    this.set({ sheet: null });
  }
  sheetEdits(ops: SheetOp[]): SheetEdit[] {
    const made = ops.map((op) => ({ op, id: `${page}-${++edits}` }));
    this.sheetRun.edits.push(...made);
    return made;
  }

  /**
   * Sends edits of a sheet, with those before them not known to be made. The server makes each where its row is by then,
   * once, or refuses them; its answer says what the numbers of the next ones mean there.
   */
  async writeSheet(sent: SheetEdit[], signal: AbortSignal, n: number): Promise<Artifact> {
    const run = this.sheetRun;
    for (;;) {
      const { base, view, edits } = run;
      const left = edits.slice(0, edits.indexOf(sent.at(-1)!) + 1);
      const all = left.slice(0, MAX_OPS);
      const ops = all.map((e) => e.op);
      // To tell it from someone else's, should it be read before its answer comes.
      const made = (now: Artifact, from: Artifact) => !view && JSON.stringify(readSheet(now.content)) === JSON.stringify(withOps(readSheet((base ?? from).content), ops));
      this.sending({ n, made, ops });
      const written = await api.updateArtifact(
        this.id,
        { expectedKind: "sheet", ops, burst: this.made || false, ...(base ? { madeTo: base.revision, opIds: all.map((e) => e.id), ...(view ? { view } : {}) } : {}) },
        signal,
      );
      this.answered(written, false, n);
      // Those of edits answered before are told already.
      const over = (written.over ?? []).filter((o) => sent.some((e) => e.id === o.opId));
      if (over.length > 0) this.set({ overCells: [...this.shown.overCells, ...over] });
      if (written.view !== null && run.base === base) {
        if (base) Object.assign(run, { base: written, view: written.view });
        edits.splice(0, all.length);
      } else if (all.length < left.length) throw new Error("Where the rest of these edits goes is not known.");
      if (all.length === left.length) return written;
    }
  }

  /** Something is still to be saved, or to be told. */
  get open(): boolean {
    return this.queue.busy || this.sheetRun.unanswered + this.frameRun.unanswered + this.textRun.unanswered > 0 || this.shown.text !== null;
  }

  /** Forgotten once no page shows it and nothing is left to do or tell. */
  private prune(): void {
    if (this.listeners.size === 0 && !this.open && this.shown.error === null && this.shown.ticksGone.length === 0 && this.shown.over === null && this.shown.overCells.length === 0 && byArtifact.get(this.id) === this) byArtifact.delete(this.id);
  }
}

const byArtifact = new Map<string, ArtifactSaves>();

/** Whether changes to artifacts are still on their way, or one could not be saved and only this page has it. */
export function savesNow(): "saved" | "saving" | "lost" {
  const all = [...byArtifact.values()];
  if (gone.some((g) => g.version !== null) || all.some((s) => s.shown.lost !== null || (!s.queue.busy && (s.saveFailed || (s.shown.text !== null && s.textRun.failed))))) return "lost";
  return all.some((s) => s.open) ? "saving" : "saved";
}

/** The saves of an artifact, read by its page. */
export function useSaves(id: string): ArtifactSaves {
  let found = byArtifact.get(id);
  if (!found) byArtifact.set(id, (found = new ArtifactSaves(id)));
  const saves = found;
  useSyncExternalStore(saves.subscribe, saves.current);
  useEffect(() => {
    byArtifact.set(id, saves);
    return () => {
      // An error the user has seen goes with the page; that of a change still to be saved is there when they are back.
      if (!saves.open) saves.set({ error: null, ticksGone: [], over: null, overCells: [] });
    };
  }, [id, saves]);
  return saves;
}

/**
 * A write against a revision, sent as the page is left behind one that may or may not have been saved: once for each.
 * Only one of the two can be taken, or the second changes nothing.
 */
export async function eitherRevision<T extends { revision: number }>(revision: number, write: (revision: number) => Promise<T>): Promise<T> {
  const [after, before] = await Promise.allSettled([write(revision + 1), write(revision)]);
  const taken = [after, before].flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (taken.length === 0) throw (before as PromiseRejectedResult).reason;
  return taken.reduce((a, b) => (b.revision > a.revision ? b : a));
}
