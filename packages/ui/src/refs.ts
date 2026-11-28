/** A file ref's lines, 1-based and inclusive, as the server stores them: `src/a.ts#L40-80`. */
export interface LineRange {
  start: number;
  end: number;
}

const LINE_SUFFIX = /#L(\d+)(?:-(\d+))?$/;

/** Splits a stored file ref target into its path and line range (null when it points at the whole file). */
export function fileTarget(target: string): { path: string; lines: LineRange | null } {
  const m = LINE_SUFFIX.exec(target);
  if (!m) return { path: target, lines: null };
  const start = Number(m[1]);
  return { path: target.slice(0, m.index), lines: { start, end: m[2] === undefined ? start : Number(m[2]) } };
}

/** `L40` for one line, `L40–80` for several. */
export function rangeLabel(lines: LineRange): string {
  return lines.end === lines.start ? `L${lines.start}` : `L${lines.start}–${lines.end}`;
}

/** Whether 1-based line `n` falls in `lines`. */
export function inRange(lines: LineRange | null | undefined, n: number): boolean {
  return !!lines && n >= lines.start && n <= lines.end;
}
