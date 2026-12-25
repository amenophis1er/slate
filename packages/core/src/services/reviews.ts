import { SlateError, invalid } from "../errors.js";
import { type GhRepo, prFromUrl, prNumber } from "../gh.js";
import { remoteRepo } from "../git.js";
import { itemKey, resolveFinding, resolveReviewId, takeReviewNumber } from "../keys.js";
import { findingsSettleSchema, reviewCreateSchema, reviewFileSchema, reviewGetSchema, reviewListSchema, reviewStartSchema } from "../schemas.js";
import type { FindingsSettleInput, ReviewCreateInput, ReviewFileInput, ReviewGetInput, ReviewListInput, ReviewStartInput } from "../schemas.js";
import type { Author, Finding, Review, ReviewList, ReviewWithOthers, SettledFinding } from "../types.js";
import { reviewsArrive, waitFrom } from "./arrivals.js";
import { absolute, checkedOut } from "./checkout.js";
import { type Ctx, parse } from "./context.js";
import { caller } from "./moves.js";
import type { ProjectService } from "./projects.js";
import type { RefService } from "./refs.js";
import { type FindingRow, REVIEW_SELECT, type ReviewRow, heldBack, latestCommit, nameOf, openCount, reviewRows, sameCommit, stateOf, toFinding, toReview } from "./review-rows.js";
import { type ItemRow, itemRow, projectRow } from "./rows.js";

/** Reviews an item takes: past it a new one is refused. */
export const MAX_REVIEWS = 100;
/** One started and never filed is forgotten after this long, when the next is started. */
const FORGOTTEN_MS = 24 * 60 * 60_000;

type Reviewed = Pick<ReviewStartInput, "itemId" | "pr" | "cwd" | "commit" | "branch">;
type Report = Pick<ReviewCreateInput, "summary" | "findings"> & { verdict: "clear" | "changes" };

export function createReviewService(ctx: Ctx, projects: ProjectService, refs: RefService) {
  const { store } = ctx;
  const db = store.db;
  const labelOf = (row: ItemRow) => itemKey(row.project_key ?? null, row.number) ?? row.id;
  const one = (id: string) => db.prepare(`${REVIEW_SELECT} WHERE r.id = ?`).get(id) as unknown as ReviewRow;

  function changed(item: ItemRow): void {
    reviewsArrive(store, item.id, ctx.now());
    ctx.emit("item.reviews", { workspaceId: projectRow(store, item.project_id).workspace_id, projectId: item.project_id, id: item.id });
  }

  function author(name: string | undefined): Author {
    const who = caller();
    return { by: who?.by === "user" || who?.by === "agent" ? who.by : null, name: name ?? null, client: who?.client ?? null };
  }

  function findingsOf(rows: ReviewRow[]): Map<string, Finding[]> {
    const names = new Map(rows.map((r) => [r.id, nameOf(r)]));
    const read = db.prepare("SELECT * FROM findings WHERE review_id = ? ORDER BY number");
    return new Map(rows.map((r) => [r.id, (read.all(r.id) as unknown as FindingRow[]).map((f) => toFinding(f, r, names))]));
  }

  /** An item's reviews as this caller may read them. */
  function read(itemId: string, { as, all }: { as?: string | undefined; all?: boolean | undefined }): { reviews: Review[]; latest: ReturnType<typeof latestCommit> } {
    const now = ctx.now();
    const rows = reviewRows(store, itemId);
    const held = all ? new Set<number>() : heldBack(rows, now);
    if (as !== undefined) {
      const id = resolveReviewId(store, as);
      const own = rows.find((r) => r.id === id);
      if (!own) throw invalid(`${as} is a review of another item`);
      if (own.filed_at === null) throw invalid(`${nameOf(own)} is not filed yet; file it, then read the others of its round`);
      held.delete(own.round);
    }
    const latest = latestCommit(store, rows);
    const findings = findingsOf(rows);
    return { latest, reviews: rows.map((r) => toReview(r, findings.get(r.id)!, latest, now, held.has(r.round))) };
  }

  /** Every review of an item, oldest first, with their findings. */
  function list(input: ReviewListInput): ReviewList {
    const { itemId, ...reader } = parse(reviewListSchema, input);
    const item = itemRow(store, itemId);
    const { reviews, latest } = read(item.id, reader);
    return {
      item: { id: item.id, key: itemKey(item.project_key ?? null, item.number), title: item.title },
      latest,
      openFindings: openCount(store, item.id),
      reviews,
    };
  }

  function get(input: ReviewGetInput): Review {
    const { id, ...reader } = parse(reviewGetSchema, input);
    const row = one(resolveReviewId(store, id));
    return read(row.item_id, reader).reviews.find((r) => r.id === row.id)!;
  }

  /** The review as who wrote it reads it, and that the others of its round are there. */
  function withOthers(id: string): ReviewWithOthers {
    const now = ctx.now();
    const row = one(id);
    const rows = reviewRows(store, row.item_id);
    const others = rows.filter((r) => r.round === row.round && r.id !== id && stateOf(r, now) !== "abandoned");
    return {
      ...toReview(row, findingsOf(rows).get(id)!, latestCommit(store, rows), now, false),
      others: others.map((r) => ({ key: nameOf(r), author: { by: r.written_by, name: r.name, client: r.client }, state: stateOf(r, now) })),
      ...waitFrom(store, row.item_id),
    };
  }

  /** The item a pull request is attached to, of the project at `cwd`, else of any for an address. */
  async function itemOfPr(pr: string, projectId: string | undefined): Promise<string> {
    const bare = prNumber(pr.replace(/^#/, ""));
    const address = bare === null ? prFromUrl(pr) : null;
    if (bare === null && !address) throw invalid(`a pull request is its number or its address, https://github.com/owner/repo/pull/42; not ${pr}`);
    if (bare !== null && projectId === undefined) throw invalid("a pull request's number needs the project's directory (cwd); give its address, or the item");
    const rows = db
      .prepare("SELECT r.target, r.item_id, i.project_id FROM refs r JOIN items i ON i.id = r.item_id WHERE r.type = 'pr' AND (?1 IS NULL OR i.project_id = ?1)")
      .all(projectId ?? null) as { target: string; item_id: string; project_id: string }[];
    const repos = new Map<string, GhRepo | null>();
    const repoOf = async (id: string) => {
      if (!repos.has(id)) repos.set(id, await remoteRepo(projectRow(store, id).path));
      return repos.get(id)!;
    };
    const named = async (text: string, id: string) => {
      const n = prNumber(text);
      const found = n === null ? prFromUrl(text) : { number: n, repo: await repoOf(id) };
      return found && `${found.repo ? `${found.repo.host}/${found.repo.owner}/${found.repo.name}`.toLowerCase() : ""}#${found.number}`;
    };
    const items = new Set<string>();
    for (const row of rows) {
      const wanted = await named(bare === null ? pr : String(bare), row.project_id);
      if ((await named(row.target, row.project_id)) === wanted) items.add(row.item_id);
    }
    const [found, second] = items;
    if (!found) throw new SlateError("not_found", `no item${projectId ? " of this project" : ""} has the pull request ${pr}; attach it to one, or name the item`, { pr });
    if (second) throw invalid(`${items.size} items have the pull request ${pr}: ${[...items].map((id) => labelOf(itemRow(store, id))).join(", ")}; name the item`);
    return found;
  }

  /** The item reviewed, and the commit read. */
  async function subject({ itemId, pr, cwd, commit, branch }: Reviewed): Promise<{ itemId: string; commit: string; branch: string | null }> {
    absolute(cwd);
    const here = cwd === undefined ? null : projects.resolve(cwd);
    let id: string;
    if (itemId !== undefined) id = itemRow(store, itemId).id;
    else if (pr !== undefined) id = await itemOfPr(pr, here?.project?.id);
    else if (here?.item) id = here.item.id;
    else throw new SlateError("no_context", `which item is reviewed? ${cwd === undefined ? "Name it, or its pull request" : `The branch at ${cwd} names none; name it, or its pull request`}`);
    const { project_id: projectId } = itemRow(store, id);
    const at = cwd === undefined ? {} : await checkedOut(projects, cwd, projectId);
    const read = commit ?? at.commit;
    if (!read) throw invalid("which commit was read? Give its sha, or the directory it is checked out in (cwd), in the item's project");
    const full = (await refs.findCommit(refs.sourcesForItem(id), read))?.sha ?? read.toLowerCase();
    // The branch checked out is where the work is when it is at that commit, and not the one everything lands on.
    const theirs = at.branch && at.commit && sameCommit(at.commit, full) && !/^(main|master)$/.test(at.branch) ? at.branch : null;
    return { itemId: id, commit: full, branch: branch ?? theirs };
  }

  /** In the caller's transaction. */
  function insert({ itemId, commit, branch }: Awaited<ReturnType<typeof subject>>, reviewer: string): { id: string; item: ItemRow } {
    const item = itemRow(store, itemId);
    const now = ctx.now();
    db.prepare("DELETE FROM reviews WHERE item_id = ? AND filed_at IS NULL AND created_at < ?").run(item.id, new Date(Date.parse(now) - FORGOTTEN_MS).toISOString());
    const rows = reviewRows(store, item.id);
    if (rows.length >= MAX_REVIEWS) {
      throw new SlateError("reviews_full", `${labelOf(item)} has ${MAX_REVIEWS} reviews, the most it takes; this one was not kept. The user can delete some.`, { limit: MAX_REVIEWS });
    }
    const round = rows.find((r) => sameCommit(r.commit_sha, commit))?.round ?? Math.max(0, ...rows.map((r) => r.round)) + 1;
    const id = ctx.newId();
    const who = author(reviewer);
    db.prepare("INSERT INTO reviews (id, number, project_id, item_id, commit_sha, round, branch, written_by, name, client, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      id,
      takeReviewNumber(store, item.project_id),
      item.project_id,
      item.id,
      commit,
      round,
      branch,
      // The page files none, so nothing that is filed is the user's word.
      who.by === "agent" ? "agent" : null,
      reviewer,
      who.client,
      now,
    );
    return { id, item };
  }

  /** In the caller's transaction. */
  function write(id: string, { verdict, summary, findings = [] }: Report): void {
    db.prepare("UPDATE reviews SET verdict = ?, summary = ?, filed_at = ? WHERE id = ?").run(verdict, summary ?? null, ctx.now(), id);
    const add = db.prepare("INSERT INTO findings (review_id, number, severity, file, line, text) VALUES (?, ?, ?, ?, ?, ?)");
    findings.forEach((f, i) => add.run(id, i + 1, f.severity, f.file ?? null, f.line ?? null, f.text));
  }

  /** Says that somebody reviews a commit of an item: its round is held back from other reviewers until it is filed. */
  async function start(input: ReviewStartInput): Promise<ReviewWithOthers> {
    const { reviewer, ...what } = parse(reviewStartSchema, input);
    const about = await subject(what);
    return store.tx(() => {
      const { id, item } = insert(about, reviewer);
      changed(item);
      return withOthers(id);
    });
  }

  /** A review filed whole, without having been started. */
  async function create(input: ReviewCreateInput): Promise<ReviewWithOthers> {
    const { reviewer, verdict, summary, findings, ...what } = parse(reviewCreateSchema, input);
    const about = await subject(what);
    return store.tx(() => {
      const { id, item } = insert(about, reviewer);
      write(id, { verdict, summary, findings });
      changed(item);
      return withOthers(id);
    });
  }

  /** What a review that was started came to. It is filed once. */
  function file(input: ReviewFileInput): ReviewWithOthers {
    const { id: ref, ...report } = parse(reviewFileSchema, input);
    return store.tx(() => {
      const row = one(resolveReviewId(store, ref));
      if (row.filed_at !== null) throw new SlateError("conflict", `${nameOf(row)} was filed already; start another review, or settle its findings`, { id: row.id });
      write(row.id, report);
      changed(itemRow(store, row.item_id));
      return withOthers(row.id);
    });
  }

  /** Marks findings fixed, declined, duplicates of another one, or open again: all of them, or none. The answer leaves out what they say, which may be held back. */
  async function settle(input: FindingsSettleInput): Promise<SettledFinding[]> {
    const { findings, name } = parse(findingsSettleSchema, input);
    // By project too: a short sha may name another commit in another one's repository.
    const shas = new Map<string, string>();
    const inProject = (review: ReviewRow, commit: string) => `${review.project_id} ${commit}`;
    for (const f of findings) {
      if (f.commit === undefined) continue;
      const review = one(resolveFinding(store, f.finding).reviewId);
      const at = inProject(review, f.commit);
      if (!shas.has(at)) shas.set(at, (await refs.findCommit(refs.sourcesForItem(review.item_id), f.commit))?.sha ?? f.commit.toLowerCase());
    }
    return store.tx(() => {
      const items = new Set<string>();
      const who = author(name);
      const done = findings.map((f) => {
        const at = resolveFinding(store, f.finding);
        const review = one(at.reviewId);
        const was = db.prepare("SELECT * FROM findings WHERE review_id = ? AND number = ?").get(at.reviewId, at.number) as unknown as FindingRow;
        const same = f.of === undefined ? null : original(f.of, at, review);
        const next = { commit: f.commit === undefined ? null : shas.get(inProject(review, f.commit)) ?? f.commit.toLowerCase(), reason: f.reason ?? null };
        if (was.state !== f.state || was.commit_sha !== next.commit || was.reason !== next.reason || was.same_review !== (same?.reviewId ?? null) || was.same_number !== (same?.number ?? null)) {
          const open = f.state === "open";
          db.prepare(
            "UPDATE findings SET state = ?, commit_sha = ?, reason = ?, same_review = ?, same_number = ?, settled_by = ?, settled_name = ?, settled_client = ?, settled_at = ? WHERE review_id = ? AND number = ?",
          ).run(f.state, next.commit, open ? null : next.reason, same?.reviewId ?? null, same?.number ?? null, open ? null : who.by, open ? null : who.name, open ? null : who.client, open ? null : ctx.now(), at.reviewId, at.number);
          items.add(review.item_id);
        }
        return { reviewId: at.reviewId, number: at.number, itemId: review.item_id };
      });
      for (const id of items) changed(itemRow(store, id));
      const read = new Map([...new Set(done.map((d) => d.itemId))].map((id) => [id, findingsOf(reviewRows(store, id))]));
      return done.map((d) => {
        const { key, state, settled } = read.get(d.itemId)!.get(d.reviewId)![d.number - 1]!;
        return { key, state, settled };
      });
    });
  }

  /** The finding another one repeats: of the same item, and not itself a duplicate, so that one state says how it goes. */
  function original(ref: string, of: { reviewId: string; number: number }, review: ReviewRow): { reviewId: string; number: number } {
    const at = resolveFinding(store, ref);
    const row = db.prepare("SELECT f.*, r.item_id FROM findings f JOIN reviews r ON r.id = f.review_id WHERE f.review_id = ? AND f.number = ?").get(at.reviewId, at.number) as unknown as FindingRow & { item_id: string };
    const called = `${nameOf(review)}.${of.number}`;
    if (at.reviewId === of.reviewId && at.number === of.number) throw invalid(`${called} cannot repeat itself`);
    if (row.item_id !== review.item_id) throw invalid(`${ref} is of another item than ${called}`);
    if (row.state === "duplicate") throw invalid(`${ref} is a duplicate itself; name the one it repeats, ${nameOf(one(row.same_review!))}.${row.same_number}`);
    if (db.prepare("SELECT 1 FROM findings WHERE same_review = ? AND same_number = ?").get(of.reviewId, of.number)) throw invalid(`other findings repeat ${called}; settle ${ref} as a duplicate of ${called} instead`);
    return at;
  }

  /** Deletes a review for good. Findings elsewhere that repeat one of its own are open again: nothing says any more how they went. */
  function remove(ref: string): void {
    store.tx(() => {
      const row = one(resolveReviewId(store, ref));
      db.prepare(
        "UPDATE findings SET state = 'open', reason = NULL, same_review = NULL, same_number = NULL, settled_by = NULL, settled_name = NULL, settled_client = NULL, settled_at = NULL WHERE same_review = ? AND review_id <> ?",
      ).run(row.id, row.id);
      db.prepare("DELETE FROM reviews WHERE id = ?").run(row.id);
      changed(itemRow(store, row.item_id));
    });
  }

  return { list, get, start, create, file, settle, remove };
}

export type ReviewService = ReturnType<typeof createReviewService>;
