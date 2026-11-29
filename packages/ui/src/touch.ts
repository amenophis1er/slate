import type { ItemCommitSummary } from "./api";

/** The Architecture tab's `arch` value for the touch map; a view's name always starts with a letter or digit, so it never collides. */
export const TOUCH_VIEW = "_touched";

/** What the milestone picker can choose: a milestone, the items without one (null), or every item (undefined). */
export type TouchScope = string | null | undefined;

const NONE = "~none";
const ALL = "~all";

/** The scope as the URL's `milestone` parameter. */
export function scopeParam(scope: TouchScope): string {
  return scope === undefined ? ALL : scope === null ? NONE : scope;
}

/** The URL's `milestone` parameter back as a scope; a missing one is `fallback`. */
export function scopeFrom(param: string | null, fallback: TouchScope): TouchScope {
  if (param === null) return fallback;
  return param === ALL ? undefined : param === NONE ? null : param;
}

/** A fingerprint of a project's commit index: it changes whenever a commit relates to an item, so the touch map refetches. */
export function commitStamp(items: Record<string, ItemCommitSummary> | undefined): string {
  if (!items) return "";
  let count = 0;
  let newest = "";
  for (const s of Object.values(items)) {
    count += s.count;
    const at = `${s.last.date} ${s.last.sha}`;
    if (at > newest) newest = at;
  }
  return `${count}:${newest}`;
}

/** One item's part of the index, for the drawer. */
export function itemStamp(summary: ItemCommitSummary | undefined): string {
  return summary ? `${summary.count}:${summary.last.sha}` : "0";
}

/** The heat step of `value` against the column's `max`: 0 for none, then 1 to 3 by thirds. */
export function heatStep(value: number, max: number): 0 | 1 | 2 | 3 {
  if (value <= 0 || max <= 0) return 0;
  const share = value / max;
  return share > 2 / 3 ? 3 : share > 1 / 3 ? 2 : 1;
}

/**
 * The key a touched entry is known by across responses and in the URL: `component:<id>` for a component (whose id could
 * otherwise read as a package's), the fact node id for a package (`package:@app/core`), and `other`.
 */
export const touchKey = (c: { kind: string; id: string }) => (c.kind === "component" ? `component:${c.id}` : c.id);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
