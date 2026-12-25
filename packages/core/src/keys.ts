/**
 * Readable item keys (SLT-42): a project key of 2 to 5 uppercase letters, unique across the store,
 * and a per-project item number that is never reused. The nanoid stays the primary key.
 */
import { SlateError, invalid, notFound } from "./errors.js";
import type { Store } from "./store.js";

export const PROJECT_KEY = /^[A-Z]{2,5}$/;
/** An item key as people type it: case-insensitive, `SLT-42`. */
const ITEM_KEY = /^([A-Za-z]{2,5})-(\d{1,9})$/;

/**
 * A key suggested from a project name: initials when it has several words (`widget-plugins` → WPL,
 * then the last word's consonants), else the first letter and the consonants after it (`slate` → SLT,
 * `moss` → MS),
 * longer or with a changed last letter when taken.
 */
export function suggestKey(name: string, taken: (key: string) => boolean): string {
  const words = name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z]+/)
    .filter(Boolean)
    .map((w) => w.toUpperCase());
  const letters = words.join("");
  if (!letters) return fallback(taken);
  const consonants = (w: string) => w[0]! + w.slice(1).replace(/[AEIOU]/g, "").replace(/(.)\1+/g, "$1");
  const base = words.length > 1 ? words.map((w) => w[0]).join("") + consonants(words.at(-1)!).slice(1) : consonants(letters);
  const pool = `${base}${letters}`;
  // Two consonants make a two-letter key (`moss` → MS) rather than one padded with a repeat.
  for (let length = Math.min(3, Math.max(2, base.length)); length <= 5; length++) {
    const key = pool.slice(0, length).padEnd(2, "X");
    if (key.length >= 2 && !taken(key)) return key;
  }
  const stem = pool.slice(0, 2).padEnd(2, "X");
  for (const a of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    if (!taken(`${stem}${a}`)) return `${stem}${a}`;
  }
  return fallback(taken);
}

function fallback(taken: (key: string) => boolean): string {
  for (let n = 0; ; n++) {
    let key = "";
    let rest = n;
    do {
      key = String.fromCharCode(65 + (rest % 26)) + key;
      rest = Math.floor(rest / 26);
    } while (rest > 0);
    key = `PX${key}`.slice(0, 5);
    if (!taken(key)) return key;
  }
}

/** Whether a key belongs to a project now or did once (and so still resolves). */
export function keyTaken(store: Store, key: string, except?: string): boolean {
  const row = store.db.prepare("SELECT project_id FROM project_keys WHERE key = ?").get(key) as { project_id: string } | undefined;
  return row !== undefined && row.project_id !== except;
}

/** Gives every project without a key one, suggested from its name. Run after migrations; a no-op once all have keys. */
export function backfillProjectKeys(store: Store): void {
  const missing = store.db.prepare("SELECT id, name FROM projects WHERE key IS NULL ORDER BY created_at, id").all() as { id: string; name: string }[];
  if (missing.length === 0) return;
  store.tx(() => {
    for (const p of missing) setProjectKey(store, p.id, suggestKey(p.name, (k) => keyTaken(store, k)));
  });
}

/** Sets a project's key, keeping the old one as an alias, and rewrites its items' keys. */
export function setProjectKey(store: Store, projectId: string, key: string): void {
  if (!PROJECT_KEY.test(key)) throw invalid("a project key is 2 to 5 letters, A to Z", { key });
  if (keyTaken(store, key, projectId)) throw new SlateError("conflict", `the key ${key} belongs to another project`, { key });
  store.db.prepare("UPDATE projects SET key = ? WHERE id = ?").run(key, projectId);
  store.db.prepare("INSERT OR IGNORE INTO project_keys (key, project_id) VALUES (?, ?)").run(key, projectId);
}

/** An artifact key as people type it: case-insensitive, `SLT-A3`. No item key reads this way, so the two never collide. */
const ARTIFACT_KEY = /^([A-Za-z]{2,5})-[Aa](\d{1,9})$/;

/** An artifact's key: its project's key, `-A`, and its number. Null while the project has no key. */
export function artifactKey(projectKey: string | null, number: number | null): string | null {
  return projectKey && number !== null ? `${projectKey}-A${number}` : null;
}

/** The next artifact number for a project, taken in the caller's transaction. */
export function takeArtifactNumber(store: Store, projectId: string): number {
  const row = store.db.prepare("UPDATE projects SET next_artifact_number = next_artifact_number + 1 WHERE id = ? RETURNING next_artifact_number - 1 AS n").get(projectId) as
    | { n: number }
    | undefined;
  if (!row) throw notFound("project", projectId);
  return row.n;
}

/** The artifact id for a reference: the id itself, or a key (`SLT-A3`, any case, a project's current or old key). Unknown → not_found. */
export function resolveArtifactId(store: Store, ref: string): string {
  const exact = store.db.prepare("SELECT id FROM artifacts WHERE id = ?").get(ref) as { id: string } | undefined;
  if (exact) return exact.id;
  const keyed = ARTIFACT_KEY.exec(ref.trim());
  const row = keyed
    ? (store.db
        .prepare(
          // Its key now, or one it had before it moved to another project.
          `SELECT a.id FROM artifacts a JOIN project_keys k ON k.project_id = a.project_id WHERE k.key = ?1 AND a.number = ?2
           UNION ALL
           SELECT o.artifact_id FROM artifact_old_keys o JOIN project_keys k ON k.project_id = o.project_id WHERE k.key = ?1 AND o.number = ?2
           LIMIT 1`,
        )
        .get(keyed[1]!.toUpperCase(), Number(keyed[2])) as { id: string } | undefined)
    : undefined;
  if (!row) throw notFound("artifact", ref);
  return row.id;
}

/** Whether a text is shaped like an artifact's id (see newId), not like a key (`SLT-A3`, or `A3` in its project). */
export function isArtifactId(text: string): boolean {
  return /^[A-Za-z0-9_-]{10}$/.test(text) && !ARTIFACT_KEY.test(text) && !/^[Aa]\d+$/.test(text);
}

/** An issue key as people type it: `SLT-I3`. Neither an item key nor an artifact key reads this way. */
const ISSUE_KEY = /^([A-Za-z]{2,5})-[Ii](\d{1,9})$/;

/** An issue's key: its project's key, `-I`, and its number. Null while the project has no key. */
export function issueKey(projectKey: string | null, number: number): string | null {
  return projectKey ? `${projectKey}-I${number}` : null;
}

/** The next issue number for a project, taken in the caller's transaction. */
export function takeIssueNumber(store: Store, projectId: string): number {
  const row = store.db.prepare("UPDATE projects SET next_issue_number = next_issue_number + 1 WHERE id = ? RETURNING next_issue_number - 1 AS n").get(projectId) as
    | { n: number }
    | undefined;
  if (!row) throw notFound("project", projectId);
  return row.n;
}

/** The issue id for a reference: the id itself, or a key (`SLT-I3`, any case, a project's current or old key). Unknown → not_found. */
export function resolveIssueId(store: Store, ref: string): string {
  const exact = store.db.prepare("SELECT id FROM issues WHERE id = ?").get(ref) as { id: string } | undefined;
  if (exact) return exact.id;
  const keyed = ISSUE_KEY.exec(ref.trim());
  const row = keyed
    ? (store.db.prepare("SELECT s.id FROM issues s JOIN project_keys k ON k.project_id = s.project_id WHERE k.key = ? AND s.number = ?").get(keyed[1]!.toUpperCase(), Number(keyed[2])) as
        | { id: string }
        | undefined)
    : undefined;
  if (!row) throw notFound("issue", ref);
  return row.id;
}

/** A message key as people type it: `SLT-M3`. No other key reads this way. */
const MESSAGE_KEY = /^([A-Za-z]{2,5})-[Mm](\d{1,9})$/;

/** A message's key: its project's key, `-M`, and its number. Null while the project has no key. */
export function messageKey(projectKey: string | null, number: number): string | null {
  return projectKey ? `${projectKey}-M${number}` : null;
}

/** The next message number for a project, taken in the caller's transaction. */
export function takeMessageNumber(store: Store, projectId: string): number {
  const row = store.db.prepare("UPDATE projects SET next_message_number = next_message_number + 1 WHERE id = ? RETURNING next_message_number - 1 AS n").get(projectId) as
    | { n: number }
    | undefined;
  if (!row) throw notFound("project", projectId);
  return row.n;
}

/** The message id for a reference: the id itself, or a key (`SLT-M3`, any case, a project's current or old key). Unknown → not_found. */
export function resolveMessageId(store: Store, ref: string): string {
  const exact = store.db.prepare("SELECT id FROM messages WHERE id = ?").get(ref) as { id: string } | undefined;
  if (exact) return exact.id;
  const keyed = MESSAGE_KEY.exec(ref.trim());
  const row = keyed
    ? (store.db.prepare("SELECT m.id FROM messages m JOIN project_keys k ON k.project_id = m.project_id WHERE k.key = ? AND m.number = ?").get(keyed[1]!.toUpperCase(), Number(keyed[2])) as
        | { id: string }
        | undefined)
    : undefined;
  if (!row) throw notFound("message", ref);
  return row.id;
}

/** A review key as people type it: `SLT-R12`; `SLT-R12.3` is its third finding. No other key reads this way. */
const REVIEW_KEY = /^([A-Za-z]{2,5})-[Rr](\d{1,9})$/;
const FINDING = /^(.+)\.(\d{1,4})$/;

/** A review's key: its project's key, `-R`, and its number. Null while the project has no key. */
export function reviewKey(projectKey: string | null, number: number): string | null {
  return projectKey ? `${projectKey}-R${number}` : null;
}

/** The next review number for a project, taken in the caller's transaction. */
export function takeReviewNumber(store: Store, projectId: string): number {
  const row = store.db.prepare("UPDATE projects SET next_review_number = next_review_number + 1 WHERE id = ? RETURNING next_review_number - 1 AS n").get(projectId) as
    | { n: number }
    | undefined;
  if (!row) throw notFound("project", projectId);
  return row.n;
}

/** The review id for a reference: the id itself, or a key (`SLT-R12`, any case, a project's current or old key). Unknown → not_found. */
export function resolveReviewId(store: Store, ref: string): string {
  const exact = store.db.prepare("SELECT id FROM reviews WHERE id = ?").get(ref) as { id: string } | undefined;
  if (exact) return exact.id;
  const keyed = REVIEW_KEY.exec(ref.trim());
  const row = keyed
    ? (store.db.prepare("SELECT r.id FROM reviews r JOIN project_keys k ON k.project_id = r.project_id WHERE k.key = ? AND r.number = ?").get(keyed[1]!.toUpperCase(), Number(keyed[2])) as
        | { id: string }
        | undefined)
    : undefined;
  if (!row) throw notFound("review", ref);
  return row.id;
}

/** The finding a reference names: its review's key or id, a dot, and its number there (`SLT-R12.3`). Unknown → not_found. */
export function resolveFinding(store: Store, ref: string): { reviewId: string; number: number } {
  const m = FINDING.exec(ref.trim());
  if (!m) throw invalid(`a finding is named by its review and its number there, like SLT-R12.3; not ${ref}`);
  const reviewId = resolveReviewId(store, m[1]!);
  const number = Number(m[2]);
  if (!store.db.prepare("SELECT 1 FROM findings WHERE review_id = ? AND number = ?").get(reviewId, number)) throw notFound("finding", ref);
  return { reviewId, number };
}

/** The next item number for a project, taken in the caller's transaction. */
export function takeItemNumber(store: Store, projectId: string): number {
  const row = store.db.prepare("UPDATE projects SET next_number = next_number + 1 WHERE id = ? RETURNING next_number - 1 AS n").get(projectId) as
    | { n: number }
    | undefined;
  if (!row) throw notFound("project", projectId);
  return row.n;
}

/**
 * The item id for a reference: the id itself, or a key (`SLT-42`, any case, a project's current or
 * old key). With `projectId`, a bare number (`42`) names an item of that project. Unknown → not_found.
 */
export function resolveItemId(store: Store, ref: string, projectId?: string): string {
  const exact = store.db.prepare("SELECT id FROM items WHERE id = ?").get(ref) as { id: string } | undefined;
  if (exact) return exact.id;
  const keyed = ITEM_KEY.exec(ref.trim());
  let row: { id: string } | undefined;
  if (keyed) {
    row = store.db
      .prepare("SELECT i.id FROM items i JOIN project_keys k ON k.project_id = i.project_id WHERE k.key = ? AND i.number = ?")
      .get(keyed[1]!.toUpperCase(), Number(keyed[2])) as { id: string } | undefined;
  } else if (projectId && /^\d{1,9}$/.test(ref.trim())) {
    row = store.db.prepare("SELECT id FROM items WHERE project_id = ? AND number = ?").get(projectId, Number(ref.trim())) as { id: string } | undefined;
  }
  if (!row) throw notFound("item", ref);
  return row.id;
}

/** `SLT-42` for an item row, or null for a project that has no key yet. */
export function itemKey(projectKey: string | null, number: number | null): string | null {
  return projectKey && number ? `${projectKey}-${number}` : null;
}
