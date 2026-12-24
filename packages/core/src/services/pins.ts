import type { Store } from "../store.js";
import type { ProjectRow } from "./rows.js";

interface Pin {
  id: string;
  archived: number;
  pinned: number;
}

/** Every pin, the shown ones first: an archived project is out of the list, and comes back at its end. */
const pins = (store: Store): Pin[] =>
  store.db.prepare("SELECT id, archived, pinned FROM projects WHERE pinned IS NOT NULL ORDER BY archived, pinned").all() as unknown as Pin[];

/** Gives the pins the places 1, 2, 3… in this order. */
function number(store: Store, ordered: { id: string }[]): void {
  const set = store.db.prepare("UPDATE projects SET pinned = ? WHERE id = ? AND pinned IS NOT ?");
  ordered.forEach(({ id }, i) => set.run(i + 1, id, i + 1));
}

/** Closes the gap that a pinned project leaves when it is archived or deleted, and gives one that is back its place. */
export const renumberPins = (store: Store): void => number(store, pins(store));

/**
 * Pins a project (`true`: at the end, or where it is when it is pinned already; a number: at that place among the
 * shown ones, the end when there are fewer) or unpins it. Says whether anything changed. It is no change to the
 * project itself: its updated_at, which Home sorts by, stays.
 */
export function pinProject(store: Store, row: ProjectRow, pinned: boolean | number): boolean {
  if (pinned === false) {
    if (row.pinned === null) return false;
    store.db.prepare("UPDATE projects SET pinned = NULL WHERE id = ?").run(row.id);
    renumberPins(store);
    return true;
  }
  if (pinned === true && row.pinned !== null) return false;
  const others = pins(store).filter((p) => p.id !== row.id);
  const shown = others.filter((p) => p.archived === 0).length;
  const at = row.archived === 1 ? others.length : pinned === true ? shown : Math.min(pinned - 1, shown);
  others.splice(at, 0, { id: row.id, archived: row.archived, pinned: 0 });
  if (row.pinned === at + 1) return false;
  number(store, others);
  return true;
}
