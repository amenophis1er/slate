import type { ArrivalKind } from "../schemas.js";
import type { Store } from "../store.js";
import { heldBack, reviewRows } from "./review-rows.js";

/** Notes that something an agent may wait for is there. In the caller's transaction. */
export function arrive(store: Store, itemId: string, kind: ArrivalKind, what: { messageId: string } | { reviewId: string }, name: string | null): void {
  const [message, review] = "messageId" in what ? [what.messageId, null] : [null, what.reviewId];
  store.db.prepare("INSERT INTO arrivals (item_id, kind, message_id, review_id, name) VALUES (?, ?, ?, ?, ?)").run(itemId, kind, message, review, name);
}

/**
 * The filed reviews of an item that can be read by now: those of a round arrive together, when none of it is being
 * written any more. Held back again by one started later, they arrive again after it, since nobody is to be woken for
 * what cannot be read. In the caller's transaction.
 */
export function reviewsArrive(store: Store, itemId: string, now: string): void {
  const rows = reviewRows(store, itemId);
  const held = heldBack(rows, now);
  const known = new Set((store.db.prepare("SELECT review_id FROM arrivals WHERE item_id = ? AND review_id IS NOT NULL").all(itemId) as { review_id: string }[]).map((r) => r.review_id));
  for (const r of rows) if (held.has(r.round) && known.has(r.id)) store.db.prepare("DELETE FROM arrivals WHERE review_id = ?").run(r.id);
  for (const r of rows) if (r.filed_at !== null && !held.has(r.round) && !known.has(r.id)) arrive(store, itemId, "review", { reviewId: r.id }, r.name);
}

/** The last place in the order of what arrived. */
export const lastArrival = (store: Store) => (store.db.prepare("SELECT coalesce(max(seq), 0) AS n FROM arrivals").get() as { n: number }).n;

/** Where who just wrote on an item can wait from, so that an answer that comes before the wait does is not missed; nothing where it cannot wait. */
export function waitFrom(store: Store, itemId: string): { after?: number } {
  const { n } = store.db.prepare("SELECT wakes_left AS n FROM items WHERE id = ?").get(itemId) as { n: number | null };
  return n ? { after: lastArrival(store) } : {};
}
