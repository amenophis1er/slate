/** The sheet of paper: its size where the reader is, and how a table is laid on it. Lengths are CSS pixels, 96 to the inch. */

const MM = 96 / 25.4;
/** Where Letter is what printers hold; A4 is everywhere else. */
const LETTER = new Set(["US", "CA", "MX", "PH", "CL", "CO", "VE", "GT", "CR", "PR"]);

export interface Paper {
  name: "A4" | "Letter";
  /** Of the room inside the margins, upright. */
  width: number;
  height: number;
}

/** The margins, in mm: the foot has room for the line at the bottom of each page. */
export const MARGIN = { top: 18, side: 18, bottom: 20 };

export function paperFor(language: string): Paper {
  let region: string | undefined;
  try {
    region = new Intl.Locale(language).region;
  } catch {
    // Not a language tag: A4.
  }
  const [name, w, h] = region && LETTER.has(region) ? (["Letter", 215.9, 279.4] as const) : (["A4", 210, 297] as const);
  // A pixel less than there is: rounding never pushes a full page's box onto a second one.
  return { name, width: Math.floor((w - 2 * MARGIN.side) * MM) - 1, height: Math.floor((h - MARGIN.top - MARGIN.bottom) * MM) - 1 };
}

/** The room on a page turned on its side: the margins stay where they are, so it is not the upright one swapped. */
export function landscape(paper: Paper): { width: number; height: number } {
  const diff = Math.round((2 * MARGIN.side - MARGIN.top - MARGIN.bottom) * MM);
  return { width: paper.height - diff, height: paper.width + diff };
}

export interface TablePlan {
  landscape: boolean;
  /** How much smaller than its own size the table is set. */
  zoom: number;
  /** The columns (by index) of each part; one part unless the table is wider than a page can hold. */
  parts: number[][];
}

/** Smaller than this, a table's text is hard to read: its columns go on several pages instead. */
const MIN_ZOOM = 0.7;

/** How a table with columns of these widths goes on paper: upright, on its side, smaller, then in parts that repeat the first column. */
export function planTable(widths: number[], paper: Paper): TablePlan {
  const all = widths.map((_, i) => i);
  const total = widths.reduce((a, w) => a + w, 0);
  if (total <= paper.width) return { landscape: false, zoom: 1, parts: [all] };
  const wide = landscape(paper).width;
  const zoom = Math.min(1, wide / total);
  if (zoom >= MIN_ZOOM) return { landscape: true, zoom, parts: [all] };
  const most = wide / MIN_ZOOM;
  // The first column says which row it is, unless it would take the room it is to explain.
  const repeat = widths[0]! <= most / 3;
  let parts = split(widths, most, repeat);
  // The same number of parts, of about the same width: not full ones and then one with a column or two.
  for (let room = most * 0.95; room > most / 3; room *= 0.95) {
    const even = split(widths, room, repeat);
    if (even.length > parts.length) break;
    parts = even;
  }
  const widest = Math.max(...parts.map((part) => part.reduce((a, i) => a + widths[i]!, 0)));
  return { landscape: true, zoom: Math.max(MIN_ZOOM, Math.min(1, wide / widest)), parts };
}

/** The columns in parts no wider than `room` (one column may be), each from the second on opening with the first column if `repeat`. */
function split(widths: number[], room: number, repeat: boolean): number[][] {
  const parts: number[][] = [];
  let part: number[] = [];
  let used = 0;
  widths.forEach((width, i) => {
    if (part.length > (repeat && parts.length > 0 ? 1 : 0) && used + width > room) {
      parts.push(part);
      part = repeat ? [0] : [];
      used = repeat ? widths[0]! : 0;
    }
    part.push(i);
    used += width;
  });
  return [...parts, part];
}
