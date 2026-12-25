import { SlateError } from "../errors.js";
import type { EventBus } from "../events.js";
import { itemKey, messageKey, reviewKey } from "../keys.js";
import { idSchema, waitSchema, wakesSchema } from "../schemas.js";
import type { ArrivalKind, WaitInput, WakesInput } from "../schemas.js";
import type { Waited } from "../types.js";
import { lastArrival, reviewsArrive } from "./arrivals.js";
import { type Ctx, parse } from "./context.js";
import { type ItemRow, itemRow, projectRow } from "./rows.js";

/** How often a wait looks again without being told: a review nobody files any more frees the others of its round, and no event says so. */
const LOOK_AGAIN_MS = 10_000;
/** What one answer names at most; the rest comes with the next wait. */
const MAX_ARRIVED = 50;

interface ArrivalRow {
  seq: number;
  kind: ArrivalKind;
  message_number: number | null;
  review_number: number | null;
  ref_id: string;
}

export function createWaitService(ctx: Ctx, events: EventBus) {
  const { store } = ctx;
  const db = store.db;
  const keyOf = (row: ItemRow) => itemKey(row.project_key ?? null, row.number);
  const wakesOf = (id: string) => (db.prepare("SELECT wakes_left AS n FROM items WHERE id = ?").get(id) as { n: number | null }).n;

  function setWakes(item: ItemRow, left: number | null): void {
    db.prepare("UPDATE items SET wakes_left = ? WHERE id = ?").run(left, item.id);
    ctx.emit("item.wakes", { workspaceId: projectRow(store, item.project_id).workspace_id, projectId: item.project_id, id: item.id });
  }

  /** Lets an item wake who waits on it so many times more, or not at all (0). For the user: MCP has no tool for it. */
  function allow(input: WakesInput): { item: Waited["item"]; wakes: number | null } {
    const { itemId, wakes } = parse(wakesSchema, input);
    return store.tx(() => {
      const item = itemRow(store, itemId);
      const next = wakes === 0 ? null : wakes;
      if (wakesOf(item.id) !== next) setWakes(item, next);
      return { item: { id: item.id, key: keyOf(item), title: item.title }, wakes: next };
    });
  }

  /** What has arrived after `after`, or after now for null. Something there takes one of the item's wake-ups. */
  function look(itemId: string, after: number | null, kinds: ArrivalKind[] | undefined, as: string | undefined): Waited {
    return store.tx(() => {
      const item = itemRow(store, itemId);
      const called = keyOf(item) ?? item.id;
      const wakes = wakesOf(item.id);
      if (wakes === null || wakes === 0) {
        const why = wakes === null ? `waiting is not turned on for ${called}` : `${called} has no wake-ups left`;
        throw new SlateError("wakes_off", `${why}. Only the user allows it, on the item's page or with slate wait allow ${called}: do not turn it on yourself. Stop here and tell them, or leave them a question on the item.`, { wakes });
      }
      reviewsArrive(store, item.id, ctx.now());
      const last = lastArrival(store);
      const from = after ?? last;
      const all = (
        db
          .prepare(
            `SELECT a.seq, a.kind, m.number AS message_number, r.number AS review_number, coalesce(a.message_id, a.review_id) AS ref_id
             FROM arrivals a LEFT JOIN messages m ON m.id = a.message_id LEFT JOIN reviews r ON r.id = a.review_id
             WHERE a.item_id = ?1 AND a.seq > ?2 AND (?3 IS NULL OR a.name IS NULL OR lower(a.name) <> lower(?3)) ORDER BY a.seq`,
          )
          .all(item.id, from, as ?? null) as unknown as ArrivalRow[]
      )
        .filter((r) => kinds === undefined || kinds.includes(r.kind));
      const rows = all.slice(0, MAX_ARRIVED);
      if (rows.length > 0) setWakes(item, wakes - 1);
      const project = item.project_key ?? null;
      return {
        item: { id: item.id, key: keyOf(item), title: item.title },
        arrived: rows.map((r) => ({ kind: r.kind, key: (r.message_number !== null ? messageKey(project, r.message_number) : reviewKey(project, r.review_number!)) ?? r.ref_id })),
        // Past what was left out too, but for what the next answer still names.
        after: all.length > rows.length ? rows.at(-1)!.seq : Math.max(from, last),
        wakes: rows.length > 0 ? wakes - 1 : wakes,
      };
    });
  }

  /**
   * Waits until something arrives on an item, or until its time is up: then `arrived` is empty, and it costs no wake-up.
   * It says what arrived, never what that says: words written by another program are read, not woken by.
   */
  async function wait(input: WaitInput, signal?: AbortSignal): Promise<Waited> {
    const { itemId, after, kinds, as, seconds = 25 } = parse(waitSchema, input);
    const { id } = itemRow(store, parse(idSchema, itemId));
    const until = Date.now() + seconds * 1000;
    let news = false;
    let wake = () => {};
    // From before the first look, so that nothing falls between it and the wait.
    const stop = events.subscribe((e) => {
      if (e.id !== id || !e.type.startsWith("item.")) return;
      news = true;
      wake();
    });
    const aborted = () => wake();
    signal?.addEventListener("abort", aborted);
    try {
      let from = after ?? null;
      for (;;) {
        // Nobody is there to be told: it would cost a wake-up for nothing.
        signal?.throwIfAborted();
        news = false;
        const found = look(id, from, kinds, as);
        const left = until - Date.now();
        if (found.arrived.length > 0 || left <= 0) return found;
        from = found.after;
        if (news) continue;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.min(left, LOOK_AGAIN_MS));
          wake = () => (clearTimeout(timer), resolve());
        });
      }
    } finally {
      stop();
      signal?.removeEventListener("abort", aborted);
    }
  }

  return { allow, wait };
}

export type WaitService = ReturnType<typeof createWaitService>;
