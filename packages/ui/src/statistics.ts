import { duration } from "@slate/core/duration";
import type { ItemMove, Stats, Status, StatsSpan } from "./api";

/** Rows of numbers a chart's axis marks: from 0, even, whole, and the last at or above the highest value. */
export function axis(highest: number): number[] {
  if (highest <= 0) return [0, 1];
  let step = 1;
  for (let size = 1; ; size *= 10) {
    const fits = [1, 2, 5].map((n) => n * size).find((n) => highest / n <= 4);
    if (fits) {
      step = fits;
      break;
    }
  }
  return Array.from({ length: Math.ceil(highest / step) + 1 }, (_, i) => i * step);
}

/** A week's Monday, `2 Mar`, from its YYYY-MM-DD: a day, not a moment, so it reads the same in every zone. */
export const weekName = (start: string) => new Date(`${start}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Each item a span measured, with its own time. */
export const timesOf = (span: StatsSpan) => new Map(span.items.map((id, i) => [id, duration(span.times[i]!)]));

/** Whether nothing asks for the user: what the page says first. */
export const calm = (s: Stats) => s.review.length + s.stuck.length + s.blocked.length + s.stale.length === 0;

/**
 * How long an item was in each column, in the order it first came to them: `now` where it still is, unless that is a
 * done one, whose time says nothing. A column still on the board is named as it is now, and `columns` says its kind;
 * one that is not keeps its last recorded name. `whole` is false for an item whose first column was not recorded.
 */
export function columnTimes(moves: ItemMove[], columns: Pick<Status, "key" | "label" | "kind">[] = [], now = Date.now()): { times: { key: string; label: string; ms: number; now: boolean }[]; whole: boolean } {
  const times = new Map<string, { key: string; label: string; ms: number; now: boolean }>();
  moves.forEach((move, i) => {
    const next = moves[i + 1];
    const { label, kind } = columns.find((c) => c.key === move.to.key) ?? move.to;
    if (!next && kind === "done") return;
    const ms = Math.max(0, (next ? Date.parse(next.at) : now) - Date.parse(move.at));
    const entry = times.get(move.to.key) ?? { key: move.to.key, label, ms: 0, now: false };
    times.set(move.to.key, { ...entry, label, ms: entry.ms + ms, now: !next });
  });
  return { times: [...times.values()], whole: moves.length > 0 && moves[0]!.from === null };
}
