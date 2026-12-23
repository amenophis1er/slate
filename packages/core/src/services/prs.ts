import { type GhRepo, ghSignedIn, prFromUrl, prNumber, readPrs } from "../gh.js";
import { remoteRepo } from "../git.js";
import type { ItemPrs, PrStatus, ProjectPrs, Ref } from "../types.js";
import { type Ctx, parse } from "./context.js";
import { idSchema } from "../schemas.js";
import { type ProjectRow, type RefRow, itemRow, projectRow, toRef } from "./rows.js";

/** How long a status is current: an open pull request's, and a merged or closed one's, which seldom changes. */
export const PR_FRESH_MS = 60_000;
export const PR_SETTLED_MS = 10 * 60_000;
/** How long past that it is still shown while GitHub does not answer; after that nothing is better than old news. */
export const PR_KEEP_MS = 5 * 60_000;
/** Before asking again about a pull request the user cannot see, and a host gh is not signed in to (or no gh at all). */
export const PR_MISSING_MS = 5 * 60_000;
/** Before asking a repository again after a failure; doubles with each one in a row. */
const RETRY_MS = 60_000;
const MAX_RETRY_MS = 15 * 60_000;
const SIGNED_IN_MS = 10 * 60_000;
/** Pull requests in one query, gh processes at once, and pull requests a board asks about (the most recently changed items'). */
const BATCH = 50;
const MAX_PROCESSES = 2;
export const MAX_BOARD_PRS = 100;

interface Pr {
  repo: GhRepo;
  number: number;
}
interface Entry {
  status: PrStatus | null;
  /** Until when `status` is current, when to ask again, and until when it may still be shown. */
  staleAt: number;
  askAt: number;
  expiresAt: number;
}

const repoKey = (r: GhRepo) => `${r.host}/${r.owner}/${r.name}`;
const prKey = (pr: Pr) => `${repoKey(pr.repo)}#${pr.number}`;

/**
 * The status of pr refs, from GitHub through gh (gh.ts). Every read answers at once with what is known and has the rest
 * fetched behind it, so nothing on the board waits for GitHub; `pending` says to look again shortly. Kept in memory
 * only, and asked for only while something reads it: with no board open, GitHub is left alone.
 */
export function createPrService(ctx: Ctx) {
  const { store } = ctx;
  const known = new Map<string, Entry>();
  /** Pull requests being asked about. */
  const asking = new Set<string>();
  /** Repositories that failed, and when to try them again. */
  const failed = new Map<string, { count: number; retryAt: number }>();
  const hosts = new Map<string, { signedIn: Promise<boolean>; until: number }>();
  const waiting: (() => Promise<void>)[] = [];
  let running = 0;
  const stop = new AbortController();

  /** Whether gh is signed in to `host`; one check serves every repository there. */
  function signedIn(host: string): Promise<boolean> {
    const current = hosts.get(host);
    if (current && current.until > Date.now()) return current.signedIn;
    const check = { signedIn: ghSignedIn(host, stop.signal), until: Infinity };
    hosts.set(host, check);
    void check.signedIn.then((yes) => (check.until = Date.now() + (yes ? SIGNED_IN_MS : PR_MISSING_MS)));
    return check.signedIn;
  }

  async function fetchBatch(repo: GhRepo, numbers: number[]): Promise<void> {
    const key = repoKey(repo);
    if (!(await signedIn(repo.host))) {
      failed.set(key, { count: 0, retryAt: Date.now() + PR_MISSING_MS });
      return;
    }
    const found = await readPrs(repo, numbers, stop.signal).catch(() => null);
    const now = Date.now();
    if (!found) {
      const count = (failed.get(key)?.count ?? 0) + 1;
      failed.set(key, { count, retryAt: now + Math.min(RETRY_MS * 2 ** (count - 1), MAX_RETRY_MS) });
      return;
    }
    failed.delete(key);
    for (const number of numbers) {
      const id = prKey({ repo, number });
      const status = found.get(number);
      if (status === undefined) {
        // GitHub failed on this one alone: what was known stands until it expires.
        const askAt = now + RETRY_MS;
        known.set(id, { ...(known.get(id) ?? { status: null, staleAt: now, expiresAt: askAt }), askAt });
        continue;
      }
      const settled = status && (status.state === "merged" || status.state === "closed") && status.checks !== "running";
      const staleAt = now + (!status ? PR_MISSING_MS : settled ? PR_SETTLED_MS : PR_FRESH_MS);
      known.set(id, { status, staleAt, askAt: staleAt, expiresAt: staleAt + PR_KEEP_MS });
    }
  }

  function pump(): void {
    while (running < MAX_PROCESSES && waiting.length > 0 && !stop.signal.aborted) {
      running++;
      // Nothing here may reach the process as an unhandled rejection, which would end the server.
      void waiting
        .shift()!()
        .catch(() => {})
        .finally(() => {
          running--;
          pump();
        });
    }
  }

  /** Has the ones that are not current fetched, one query per repository, and returns whether any is on its way. */
  function refresh(prs: Pr[]): boolean {
    if (stop.signal.aborted) return false;
    const now = Date.now();
    for (const [key, entry] of known) if (entry.expiresAt <= now) known.delete(key);
    const due = new Map<string, { repo: GhRepo; numbers: Set<number> }>();
    for (const pr of prs) {
      const key = repoKey(pr.repo);
      if (asking.has(prKey(pr)) || (known.get(prKey(pr))?.askAt ?? 0) > now || (failed.get(key)?.retryAt ?? 0) > now) continue;
      const group = due.get(key) ?? { repo: pr.repo, numbers: new Set() };
      group.numbers.add(pr.number);
      due.set(key, group);
    }
    for (const { repo, numbers } of due.values()) {
      const all = [...numbers];
      for (let i = 0; i < all.length; i += BATCH) {
        const batch = all.slice(i, i + BATCH);
        const names = batch.map((number) => prKey({ repo, number }));
        for (const name of names) asking.add(name);
        waiting.push(() => fetchBatch(repo, batch).finally(() => names.forEach((name) => asking.delete(name))));
      }
    }
    pump();
    return prs.some((pr) => asking.has(prKey(pr)));
  }

  /**
   * The pull request each pr ref names, by ref id; a number is one of the repository the project's remote points at. A
   * project without a repository has none, though slate's folder for it may lie inside one (a home folder kept in git).
   */
  async function locate(refs: Ref[], project: ProjectRow): Promise<Map<string, Pr>> {
    const out = new Map<string, Pr>();
    let own: Promise<GhRepo | null> | undefined;
    for (const ref of refs) {
      if (ref.type !== "pr") continue;
      const number = prNumber(ref.target);
      const repo = number ? await (own ??= project.no_repository === 1 ? Promise.resolve(null) : remoteRepo(project.path)) : null;
      const pr = number ? repo && { repo, number } : prFromUrl(ref.target);
      if (pr) out.set(ref.id, pr);
    }
    return out;
  }

  function statusOf(pr: Pr | undefined, until: "staleAt" | "expiresAt" = "expiresAt"): PrStatus | null {
    const entry = pr && known.get(prKey(pr));
    return entry && entry[until] > Date.now() ? entry.status : null;
  }

  /** An item's pr refs whose status is known, by ref id. */
  async function forItem(id: string): Promise<ItemPrs> {
    const item = itemRow(store, parse(idSchema, id));
    const rows = store.db.prepare("SELECT * FROM refs WHERE item_id = ? AND type = 'pr'").all(item.id) as unknown as RefRow[];
    const prs = await locate(rows.map(toRef), projectRow(store, item.project_id));
    const pending = refresh([...prs.values()]);
    const refs: ItemPrs["refs"] = {};
    for (const [refId, pr] of prs) {
      const status = statusOf(pr);
      if (status) refs[refId] = status;
    }
    return { refs, pending };
  }

  /** The pull requests of a project's unfinished items, by item id. Finished ones are not asked about: there are ever more of them. */
  async function forProject(projectId: string): Promise<ProjectPrs> {
    const project = projectRow(store, parse(idSchema, projectId));
    const rows = store.db
      .prepare(
        `SELECT r.* FROM refs r JOIN items i ON i.id = r.item_id
         WHERE i.project_id = ? AND r.type = 'pr' AND i.completed_at IS NULL
         ORDER BY i.updated_at DESC, r.created_at, r.rowid LIMIT ?`,
      )
      .all(project.id, MAX_BOARD_PRS) as unknown as RefRow[];
    const refs = rows.map(toRef);
    const prs = await locate(refs, project);
    const pending = refresh([...prs.values()]);
    const items: ProjectPrs["items"] = {};
    const seen = new Set<string>();
    for (const ref of refs) {
      const pr = prs.get(ref.id);
      const status = statusOf(pr);
      // The same pull request attached twice, by number and by address, is one.
      const once = pr && `${ref.itemId} ${prKey(pr)}`;
      if (!status || !once || seen.has(once)) continue;
      seen.add(once);
      (items[ref.itemId] ??= []).push(status);
    }
    return { items, pending };
  }

  /**
   * The refs with `pr` on each pr ref whose status is already known; asks GitHub nothing. Only while it is current: an
   * agent acts on it, and unlike an open page does not see it corrected.
   */
  async function withKnown(refs: Ref[], projectId: string): Promise<Ref[]> {
    if (known.size === 0 || !refs.some((r) => r.type === "pr")) return refs;
    const prs = await locate(refs, projectRow(store, projectId));
    return refs.map((ref) => {
      const pr = statusOf(prs.get(ref.id), "staleAt");
      return pr ? { ...ref, pr } : ref;
    });
  }

  /** Stops the processes that are running and starts no more. */
  function close(): void {
    waiting.length = 0;
    asking.clear();
    stop.abort();
  }

  return { forItem, forProject, withKnown, close };
}

export type PrService = ReturnType<typeof createPrService>;
