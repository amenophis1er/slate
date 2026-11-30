/** One line of a comparison: in both texts, only in the new one, or only in the old one. */
export interface DiffLine {
  kind: "same" | "add" | "del";
  text: string;
}

/** A stretch of unchanged lines left out of a comparison, or the lines to show. */
export type DiffPart = { skipped: number } | { lines: DiffLine[] };

/** Past this many changed lines the search stops and the middle is shown as all removed, then all added. */
const MAX_EDITS = 3000;

const split = (text: string) => (text === "" ? [] : text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n"));

/**
 * The lines of `before` and `after` as one comparison, in order (Myers' shortest edit script, by line). Lines the two
 * share at the start and end are matched first, so a small change in a long text is cheap.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = split(before);
  const b = split(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const same = (lines: string[]): DiffLine[] => lines.map((text) => ({ kind: "same", text }));
  return [...same(a.slice(0, start)), ...middle(a.slice(start, a.length - end), b.slice(start, b.length - end)), ...same(a.slice(a.length - end))];
}

function middle(a: string[], b: string[]): DiffLine[] {
  const replaced = (): DiffLine[] => [...a.map((text): DiffLine => ({ kind: "del", text })), ...b.map((text): DiffLine => ({ kind: "add", text }))];
  if (a.length === 0 || b.length === 0) return replaced();
  const n = a.length;
  const m = b.length;
  const limit = Math.min(n + m, MAX_EDITS);
  // v[k + offset] is the furthest x reached on diagonal k (x - y = k); each round's reach is kept for the walk back.
  const offset = limit + 1;
  const v = new Int32Array(2 * limit + 3);
  const rounds: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= limit && found < 0; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    rounds.push(v.slice(offset - d - 1, offset + d + 2));
  }
  if (found < 0) return replaced();

  const out: DiffLine[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    // The reach after round d - 1, indexed from diagonal -(d - 1) - 1.
    const prev = rounds[d - 1]!;
    const at = (k: number) => prev[k + d]!;
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const fromK = down ? k + 1 : k - 1;
    const fromX = at(fromK);
    const fromY = fromX - fromK;
    while (x > fromX && y > fromY) out.push({ kind: "same", text: a[--x]! }), y--;
    if (down) out.push({ kind: "add", text: b[--y]! });
    else out.push({ kind: "del", text: a[--x]! });
  }
  while (x > 0 && y > 0) out.push({ kind: "same", text: a[--x]! }), y--;
  return out.reverse();
}

/** The comparison with long unchanged stretches folded: `context` lines stay around each change. */
export function foldDiff(lines: DiffLine[], context = 3): DiffPart[] {
  const keep = new Uint8Array(lines.length);
  lines.forEach((line, i) => {
    if (line.kind === "same") return;
    for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) keep[j] = 1;
  });
  const parts: DiffPart[] = [];
  let i = 0;
  while (i < lines.length) {
    let j = i;
    while (j < lines.length && keep[j] === keep[i]) j++;
    // A fold of one line would take as much room as the line.
    if (keep[i] || j - i < 2) {
      const last = parts.at(-1);
      if (last && "lines" in last) last.lines.push(...lines.slice(i, j));
      else parts.push({ lines: lines.slice(i, j) });
    } else parts.push({ skipped: j - i });
    i = j;
  }
  return parts;
}

/** How many lines a comparison adds and removes. */
export function diffCounts(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === "add") added++;
    else if (line.kind === "del") removed++;
  }
  return { added, removed };
}
