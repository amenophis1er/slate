import { branchTip } from "../git.js";
import { reviewKey } from "../keys.js";
import type { FindingState, Severity, Verdict } from "../schemas.js";
import type { Store } from "../store.js";
import type { Finding, ItemReviews, LatestCommit, Review, ReviewState } from "../types.js";

/** How long a review started is taken to be written still: past it, its round waits for it no more. */
export const REVIEW_WRITING_MS = 2 * 60 * 60_000;

export interface ReviewRow {
  id: string;
  number: number;
  project_id: string;
  project_key: string | null;
  item_id: string;
  commit_sha: string;
  round: number;
  branch: string | null;
  verdict: Verdict | null;
  summary: string | null;
  written_by: "user" | "agent" | null;
  name: string;
  client: string | null;
  created_at: string;
  filed_at: string | null;
}

export interface FindingRow {
  review_id: string;
  number: number;
  severity: Severity;
  file: string | null;
  line: number | null;
  text: string;
  state: FindingState;
  commit_sha: string | null;
  reason: string | null;
  same_review: string | null;
  same_number: number | null;
  settled_by: "user" | "agent" | null;
  settled_name: string | null;
  settled_client: string | null;
  settled_at: string | null;
}

/** Review rows with their project's key: `${REVIEW_SELECT} WHERE …`. */
export const REVIEW_SELECT = "SELECT r.*, p.key AS project_key FROM reviews r JOIN projects p ON p.id = r.project_id";

/** Whether two shas, either of them possibly short, name one commit. */
export const sameCommit = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

export const nameOf = (row: Pick<ReviewRow, "id" | "number" | "project_key">) => reviewKey(row.project_key, row.number) ?? row.id;

/** An item's reviews, oldest first. */
export function reviewRows(store: Store, itemId: string): ReviewRow[] {
  return store.db.prepare(`${REVIEW_SELECT} WHERE r.item_id = ? ORDER BY r.number`).all(itemId) as unknown as ReviewRow[];
}

export function stateOf(row: ReviewRow, now: string): ReviewState {
  if (row.filed_at !== null) return "filed";
  return Date.parse(now) - Date.parse(row.created_at) < REVIEW_WRITING_MS ? "writing" : "abandoned";
}

/**
 * The rounds of an item with a review being written still. What the others of such a round say is held back, so that
 * reviewers work apart. It keeps honest agents apart and is no lock: whoever asks for all of it, as slate's page does for
 * the user, gets it.
 */
export function heldBack(rows: ReviewRow[], now: string): Set<number> {
  return new Set(rows.filter((r) => stateOf(r, now) === "writing").map((r) => r.round));
}

/** Of an item's reviews, oldest first, the commit they should cover: where the branch they were made on is now, or else the last one reviewed. */
export function latestCommit(store: Store, rows: ReviewRow[]): LatestCommit | null {
  // Not the highest round: work may go back to a commit reviewed before.
  const last = rows.at(-1);
  if (!last) return null;
  const branch = rows.findLast((r) => r.branch !== null)?.branch ?? null;
  const { path } = store.db.prepare("SELECT path FROM projects WHERE id = ?").get(last.project_id) as { path: string };
  const tip = branch === null ? null : branchTip(path, branch);
  return { commit: tip ?? last.commit_sha, branch, fromBranch: tip !== null };
}

export function toFinding(row: FindingRow, review: ReviewRow, names: Map<string, string>): Finding {
  return {
    key: `${nameOf(review)}.${row.number}`,
    severity: row.severity,
    file: row.file,
    line: row.line,
    text: row.text,
    state: row.state,
    settled:
      row.state === "open"
        ? null
        : {
            at: row.settled_at!,
            commit: row.commit_sha,
            reason: row.reason,
            duplicateOf: row.same_review === null ? null : `${names.get(row.same_review) ?? row.same_review}.${row.same_number}`,
            author: { by: row.settled_by, name: row.settled_name, client: row.settled_client },
          },
  };
}

export function toReview(row: ReviewRow, findings: Finding[], latest: LatestCommit | null, now: string, withheld: boolean): Review {
  const state = stateOf(row, now);
  const held = state === "filed" && withheld;
  return {
    id: row.id,
    key: reviewKey(row.project_key, row.number),
    itemId: row.item_id,
    commit: row.commit_sha,
    branch: row.branch,
    round: row.round,
    current: latest !== null && sameCommit(latest.commit, row.commit_sha),
    state,
    author: { by: row.written_by, name: row.name, client: row.client },
    createdAt: row.created_at,
    filedAt: row.filed_at,
    ...(held ? { withheld: true as const } : {}),
    verdict: held ? null : row.verdict,
    summary: held ? null : row.summary,
    findings: held ? [] : findings,
  };
}

/** Findings of an item not settled yet. Those held back count too: a number says nothing of what they are, and who fixes must not take none to be left. */
export function openCount(store: Store, itemId: string): number {
  return (store.db.prepare("SELECT count(*) AS n FROM findings f JOIN reviews r ON r.id = f.review_id WHERE r.item_id = ? AND f.state = 'open'").get(itemId) as { n: number }).n;
}

/** What an item's detail carries of its reviews, or null when it has none. */
export function itemReviews(store: Store, itemId: string, now: string): ItemReviews | null {
  const rows = reviewRows(store, itemId);
  if (rows.length === 0) return null;
  const latest = latestCommit(store, rows)!;
  const held = heldBack(rows, now);
  return {
    count: rows.length,
    latest,
    current: rows
      .filter((r) => sameCommit(latest.commit, r.commit_sha) && stateOf(r, now) !== "abandoned")
      .map((r) => ({ key: nameOf(r), author: { by: r.written_by, name: r.name, client: r.client }, state: stateOf(r, now), verdict: held.has(r.round) ? null : r.verdict })),
    openFindings: openCount(store, itemId),
  };
}

/** How many findings are open on each item of a project that has some, in one query. Those held back count, as in openCount. */
export function openFindings(store: Store, projectId: string): Map<string, number> {
  const rows = store.db
    .prepare("SELECT r.item_id AS id, count(*) AS n FROM findings f JOIN reviews r ON r.id = f.review_id WHERE r.project_id = ? AND f.state = 'open' GROUP BY r.item_id")
    .all(projectId) as { id: string; n: number }[];
  return new Map(rows.map((r) => [r.id, r.n]));
}

/** What is said of an item done with its reviews unfinished, or nothing: those who reviewed asked for more, or did not see its last commit. */
export function reviewsLeft(store: Store, itemId: string, now: string): string[] {
  const rows = reviewRows(store, itemId);
  if (rows.every((r) => stateOf(r, now) === "abandoned")) return [];
  const n = openCount(store, itemId);
  // One given up says nothing, but the commit it was to read is there.
  const latest = latestCommit(store, rows)!;
  const clear = rows.some((r) => r.verdict === "clear" && sameCommit(latest.commit, r.commit_sha));
  return [
    ...(n === 0 ? [] : [n === 1 ? "a finding of its reviews is still open" : `${n} findings of its reviews are still open`]),
    ...(clear ? [] : [`no review of its latest commit (${latest.commit.slice(0, 7)}) is clear`]),
  ];
}
