import { tickIn, withTicksOf } from "@slate/core/ticks";
import { useSyncExternalStore } from "react";
import { type Board, type ItemDetail, type ItemPatch, api, ApiError } from "./api";
import { PRIORITY_NAMES } from "./components/PriorityGlyph";
import { SaveQueue } from "./inOrder";
import { eitherRevision } from "./saves";

/** The fields of a card the user edits. */
export type CardFields = Pick<ItemPatch, "title" | "details" | "milestone" | "priority" | "tags">;
type Field = keyof CardFields;

/** A change the user made to a card: fields, with what they were made from, or a box ticked in the details as they were seen. */
type Made = { to: CardFields; from: CardFields } | { tick: { seen: string; line: number } };
type CardId = Pick<ItemDetail, "id" | "key" | "title">;
/** `n`: its place in the order made. */
export type CardChange = Made & { n: number; card: CardId };

/** A change that was not made, until the user dismisses it. */
export interface CardProblem {
  n: number;
  id: string;
  /** How to name the card where another is open, or none; null when the text does. */
  name: string | null;
  text: string;
  /** What the user wrote, to copy. */
  version: string | null;
}

interface Shown {
  /** Those not saved yet, in the order made. */
  changes: CardChange[];
  problems: CardProblem[];
  /** The server does not answer, and changes wait for it. */
  away: boolean;
}
let shown: Shown = { changes: [], problems: [], away: false };
const listeners = new Set<() => void>();
function set(change: Partial<Shown>): void {
  shown = { ...shown, ...change };
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useCardSaves = () => useSyncExternalStore(subscribe, () => shown);
export const useCardChanges = () => useSyncExternalStore(subscribe, () => shown.changes);
export const dismissProblem = (n: number) => set({ problems: shown.problems.filter((p) => p.n !== n) });

/** Whether changes to cards are still on their way, or one was not saved and only this page has it. */
export const cardsNow = (): "saved" | "saving" | "lost" => (shown.problems.length > 0 ? "lost" : shown.changes.length > 0 ? "saving" : "saved");

/** The tags as they are now with those the user added and took out. */
const mergeTags = (now: string[], from: string[], to: string[]) => {
  const kept = now.filter((t) => to.includes(t) || !from.includes(t));
  return [...kept, ...to.filter((t) => !from.includes(t) && !kept.includes(t))];
};

/** `now` with the user's text; null when someone else wrote it too. Ticks made meanwhile are kept, also in a text that is saved already. */
function mergeDetails(now: string, from: string, to: string): string | null {
  return withTicksOf(to, from, now) ?? withTicksOf(now, to, now);
}

/** The fields of a card that `changes` would write over what someone else wrote there, or the box that is no longer there. */
interface Clash {
  change: CardChange;
  field: Field | null;
  text: string;
}
const priority = (level = 0) => (PRIORITY_NAMES[level] ?? "None").toLowerCase();

/**
 * A card with the user's changes made to it as it is by now. One that clashes with what someone else wrote is in it all
 * the same, for the page to show until that is settled; `clashes` has it. A card of a board has no details.
 */
export function withChanges<T extends Omit<CardFields, "details"> & { id: string; details?: string | null }>(card: T, changes: CardChange[]): { card: T; clashes: Clash[] } {
  const clashes: Clash[] = [];
  let made = card;
  for (const change of changes) {
    if (change.card.id !== card.id) continue;
    if ("tick" in change) {
      if (made.details === undefined) continue;
      const { seen, line } = change.tick;
      const next = tickIn(made.details ?? "", seen, line);
      if ("content" in next) made = { ...made, details: next.content };
      else clashes.push({ change, field: null, text: `The details changed meanwhile, and ${next.missing}, so that box was not changed.` });
      continue;
    }
    const { from, to } = change;
    /** What someone else set is named; what they wrote can be long, and is on show. */
    const clash = (field: Field, text: string) => clashes.push({ change, field, text });
    if (to.details !== undefined && made.details !== undefined) {
      const text = mergeDetails(made.details ?? "", from.details ?? "", to.details ?? "");
      if (text === null) clash("details", "The details were rewritten elsewhere meanwhile, so yours were not saved.");
      made = { ...made, details: (text ?? to.details) || null };
    }
    if (to.tags) made = { ...made, tags: mergeTags(made.tags ?? [], from.tags ?? [], to.tags) };
    const differs = (field: "title" | "milestone" | "priority") => to[field] !== undefined && made[field] !== from[field] && made[field] !== to[field];
    if (differs("title")) clash("title", `The title was changed to “${made.title}” elsewhere meanwhile, so yours was not saved.`);
    if (differs("milestone")) clash("milestone", `The milestone was set to ${made.milestone ?? "none"} elsewhere meanwhile, so your change to ${to.milestone ?? "none"} was not saved.`);
    if (differs("priority")) clash("priority", `The priority was set to ${priority(made.priority)} elsewhere meanwhile, so your change to ${priority(to.priority)} was not saved.`);
    const { details: _d, tags: _t, ...rest } = to;
    made = { ...made, ...rest };
  }
  return { card: made, clashes };
}

/** A board with the changes to its cards that are not saved yet. */
export function boardWith(board: Board, changes: CardChange[]): Board {
  if (changes.length === 0) return board;
  return { ...board, columns: board.columns.map((col) => ({ ...col, items: col.items.map((i) => withChanges(i, changes).card) })) };
}

const isConflict = (err: unknown) => err instanceof ApiError && err.code === "conflict";
let count = 0;

function problem(card: CardId, text: string, version: string | null, named = false): void {
  set({ problems: [...shown.problems, { n: ++count, id: card.id, name: named ? null : (card.key ?? `“${card.title}”`), text, version }] });
}
/** What there is to copy of a field; a priority or a tag is quicker set again. */
const versionOf = (fields: CardFields, field: Field) => (field === "title" || field === "details" ? (fields[field] ?? "") : null);

/** Whether the user wrote the details anew since: the box is as they left it there, and that change says how it went. */
const rewritten = ({ n, card }: CardChange) => shown.changes.some((c) => c.n > n && c.card.id === card.id && "to" in c && c.to.details !== undefined);

/** Someone else's stays. The user's changes to the field made since were made to a text that is not saved, and go with it. */
function giveUp({ change, field, text }: Clash): void {
  if (field === null && rewritten(change)) return set({ changes: shown.changes.filter((c) => c !== change) });
  let version: string | null = null;
  const changes = shown.changes.flatMap((c): CardChange[] => {
    if (field === null) return c === change ? [] : [c];
    if (c.card.id !== change.card.id || "tick" in c || !(field in c.to)) return [c];
    version = versionOf(c.to, field);
    const { [field]: _, ...to } = c.to;
    return Object.keys(to).length > 0 ? [{ ...c, to }] : [];
  });
  set({ changes });
  problem(change.card, text, version);
}

/** The server did not take `sent`, or never answered. */
function refused(sent: CardChange[], err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof ApiError && err.status === 404 && sent[0]) {
    const { card } = sent[0];
    const wrote: CardFields = {};
    for (const c of shown.changes) if (c.card.id === card.id && "to" in c) Object.assign(wrote, c.to);
    set({ changes: shown.changes.filter((c) => c.card.id !== card.id) });
    return problem(card, `“${card.title}” was deleted before your last change to it was saved.`, [wrote.title, wrote.details].filter(Boolean).join("\n\n") || null, true);
  }
  for (const { n } of sent) {
    const change = shown.changes.find((c) => c.n === n);
    if (!change) continue;
    let rest = shown.changes.filter((c) => c !== change);
    const told: [string, string | null][] = [];
    /** Without an answer it is not certain, and the message says so. */
    const say = (what: string) => (err instanceof ApiError ? `${what}: ${message}` : message);
    if ("tick" in change) {
      if (!rewritten(change)) told.push([say("The box was not changed"), null]);
    } else {
      for (const field of Object.keys(change.to) as Field[]) {
        // A later change to it is made to what there was before this one, and says itself how it went.
        const next = rest.find((c) => c.n > n && c.card.id === change.card.id && "to" in c && field in c.to);
        if (next) rest = rest.map((c) => (c === next && "from" in c ? { ...c, from: { ...c.from, [field]: change.from[field] } } : c));
        else told.push([say(`The ${field} ${field === "details" || field === "tags" ? "were" : "was"} not saved`), versionOf(change.to, field)]);
      }
    }
    set({ changes: rest });
    for (const [text, version] of told) problem(change.card, text, version);
  }
}

/** Where the page keeps the card as the server last told it, without the changes not saved yet. */
export interface CardCache {
  get: () => ItemDetail | undefined;
  put: (item: ItemDetail) => Promise<void>;
}

/** The changes to each card, one after the other. */
const queues = new Map<string, SaveQueue>();
function queueOf(id: string): SaveQueue {
  let queue = queues.get(id);
  if (!queue) {
    queue = new SaveQueue(
      () => queues.delete(id),
      () => set({ away: [...queues.values()].some((q) => q.away) }),
    );
    queues.set(id, queue);
  }
  return queue;
}

/**
 * Saves a change to a card, after those before it. The page shows it at once (`withChanges`), whatever it reads
 * meanwhile, and until the server has it; while the server is away it waits.
 */
export function saveCard(card: CardId, made: Made, cache: CardCache): void {
  const change: CardChange = { ...made, n: ++count, card: { id: card.id, key: card.key, title: card.title } };
  set({ changes: [...shown.changes, change] });
  /** With those before it: only when the page is left are there any, which this one then goes for, also when it is given up itself. */
  const upTo = () => shown.changes.filter((c) => c.card.id === card.id && c.n <= change.n);
  let sent: CardChange[] = [];
  void queueOf(card.id)
    .whole((signal, behind) => {
      sent = upTo();
      return write(card.id, upTo, cache, signal, behind);
    })
    .catch((err: unknown) => {
      refused(sent, err);
      const now = cache.get();
      if (now) void cache.put(now);
    });
}

/**
 * Makes the changes to the card as it is by now, against its revision: nothing someone else wrote meanwhile goes unseen,
 * and a change that was made without its answer coming is found there, and not made again.
 */
async function write(id: string, changes: () => CardChange[], cache: CardCache, signal: AbortSignal, behind: boolean): Promise<void> {
  const known = cache.get();
  let now = known ?? (await api.item(id, signal));
  let read = !known;
  for (;;) {
    const sent = changes();
    if (sent.length === 0) return;
    const { card, clashes } = withChanges(now, sent);
    if (clashes.length > 0) {
      // Only the card as it is says so for certain, not what the page has of it.
      if (!read) [now, read] = [await api.item(id, signal), true];
      else {
        await cache.put(now);
        giveUp(clashes[0]!);
      }
      continue;
    }
    /** One before these may have been made, or not, and there is no time to ask. */
    const unsure = behind && !read;
    /** What was changed back goes too then: the card may have what it was changed to first. */
    const changed = (field: Field) => sent.some((c) => ("tick" in c ? field === "details" : field in c.to));
    const patch: CardFields = {};
    for (const field of ["title", "details", "milestone", "priority", "tags"] as const) if ((unsure && changed(field)) || JSON.stringify(card[field]) !== JSON.stringify(now[field])) Object.assign(patch, { [field]: card[field] });
    try {
      if (Object.keys(patch).length > 0) {
        const make = (expectedRevision: number) => api.updateItem(id, { ...patch, expectedRevision }, signal);
        now = unsure ? await eitherRevision(now.revision, make) : await make(now.revision);
      } else if (!read) {
        // Nothing to do by what the page has of the card, which may not be how it is.
        [now, read] = [await api.item(id, signal), true];
        continue;
      }
    } catch (err) {
      if (!isConflict(err)) throw err;
      [now, read] = [await api.item(id, signal), true];
      continue;
    }
    await cache.put(now);
    return set({ changes: shown.changes.filter((c) => !sent.some((s) => s.n === c.n)) });
  }
}
