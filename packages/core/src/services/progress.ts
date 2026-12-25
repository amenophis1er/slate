import { progressOf, type ChecklistProgress } from "../ticks.js";

/** Characters of details kept with their count, the oldest let go first. */
const KEPT = 8_000_000;

const counts = new Map<string, ChecklistProgress | null>();
let size = 0;

/**
 * How much of a checklist is ticked, for reads of many items at once: a board is read again at every change, and nearly
 * all of its texts are the same as before. Counting one means parsing it.
 */
export function progressIn(details: string | null): ChecklistProgress | null {
  if (!details || !details.includes("[")) return null;
  let count = counts.get(details);
  if (count === undefined) {
    count = progressOf(details);
    counts.set(details, count);
    size += details.length;
    for (const oldest of counts.keys()) {
      if (size <= KEPT) break;
      counts.delete(oldest);
      size -= oldest.length;
    }
  }
  return count && { ...count };
}

/** What is said of an item done with points left or questions open, or its reviews unfinished (`reviews`, in words), or null when nothing is. */
export function leftOpen(checklist: ChecklistProgress | undefined, questions: number, reviews: string[] = []): string | null {
  const said = [pointsLeft(checklist), questions === 0 ? null : questions === 1 ? "a question in its thread is still open" : `${questions} questions in its thread are still open`, ...reviews];
  const parts = said.filter((s) => s !== null);
  return parts.length > 2 ? `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}` : parts.join(", and ") || null;
}

/** What is said of points left, or null when none are. */
export function pointsLeft(checklist: ChecklistProgress | undefined): string | null {
  if (!checklist || checklist.done === checklist.total) return null;
  const { done, total } = checklist;
  if (total === 1) return "its only checklist point is not ticked";
  return `${total - done} of its ${total} checklist points ${total - done === 1 ? "is" : "are"} not ticked`;
}
