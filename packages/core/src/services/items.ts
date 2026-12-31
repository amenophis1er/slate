import type { z } from "zod";
import { SlateError, invalid } from "../errors.js";
import { type FindOptions, defaultBranchShas, findCommitsMentioning } from "../git.js";
import { itemKey, resolveItemId, takeItemNumber } from "../keys.js";
import {
  DEFAULT_LIST_LIMIT,
  checklistTickSchema,
  idSchema,
  itemBoardSchema,
  itemCommitsSchema,
  itemCreateManySchema,
  itemCreateSchema,
  itemFieldsSchema,
  itemListSchema,
  itemMoveSchema,
  itemClaimSchema,
  itemNextSchema,
  itemReleaseSchema,
  DEFAULT_CLAIM_MINUTES,
  itemUpdateSchema,
  projectCommitsSchema,
} from "../schemas.js";
import type {
  ChecklistTickInput,
  ItemBoardInput,
  ItemCreateInput,
  ItemCreateManyInput,
  ItemListInput,
  ItemMoveInput,
  ItemClaimInput,
  ItemNextOptions,
  ItemReleaseInput,
  ItemUpdateInput,
  StatusKind,
} from "../schemas.js";
import { pointsOf, setPoint } from "../ticks.js";
import { leftOpen, progressIn } from "./progress.js";
import type { Board, Checklist, Item, ItemCommit, ItemCommitSummary, ItemDetail, ItemSummary, NextResult, ProjectCommits, ProjectNews, ProjectRecentCommit, Status } from "../types.js";
import { type Ctx, parse } from "./context.js";
import type { LinkService } from "./links.js";
import { movedBy, recordMove } from "./moves.js";
import { keyFor, toPlace, writeWithKey } from "./ordering.js";
import type { RefService } from "./refs.js";
import { itemReviews, openFindings, reviewsLeft } from "./review-rows.js";
import { itemThread, openQuestions, projectNews } from "./thread.js";
import {
  ITEM_SELECT,
  claimOf,
  type ItemRow,
  type ProjectRow,
  type RefRow,
  effectiveStatuses,
  isBlocked,
  itemIssues,
  itemRow,
  projectRow,
  requireStatus,
  toItem,
  toProject,
  toRef,
  workspaceRow,
} from "./rows.js";

export interface Restored {
  id?: string;
  revision?: number;
  /** Used only when the item lands in a done column. */
  completedAt?: string;
}

/**
 * Puts an item at `sortKey` in column `to`. Every change of an item's column is written here, whoever asks for it (a
 * move, an import, git, columns replaced in the settings), so its completion and the record of the move go with it.
 * Within a column it only reorders, which is no move to record.
 */
export function putInColumn(
  ctx: Ctx,
  item: Pick<ItemRow, "id" | "project_id" | "status" | "completed_at">,
  workspaceId: string,
  from: Status | undefined,
  to: Status,
  sortKey: string,
  now: string,
): void {
  const completedAt = to.kind === "done" ? (item.completed_at ?? now) : null;
  const { revision } = ctx.store.db
    .prepare("UPDATE items SET status = ?, sort_key = ?, completed_at = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING revision")
    .get(to.key, sortKey, completedAt, now, item.id) as { revision: number };
  if (to.key !== item.status) recordMove(ctx, { id: item.id, projectId: item.project_id }, from ?? { key: item.status }, to, now);
  ctx.emit("item.moved", { workspaceId, projectId: item.project_id, id: item.id, revision });
}

export function createItemService(ctx: Ctx, refs: RefService, links: LinkService) {
  const { store } = ctx;
  const db = store.db;

  function detail(row: ItemRow): ItemDetail {
    const issues = itemIssues(store, row.id);
    const thread = itemThread(store, row.id);
    const reviews = itemReviews(store, row.id, ctx.now());
    return { ...toItem(row), claim: claimOf(row, ctx.now()), refs: refs.forItem(row.id), links: links.forItem(row.id), blocked: isBlocked(store, row.id), ...(issues.length > 0 ? { issues } : {}), ...(thread ? { thread } : {}), ...(reviews ? { reviews } : {}) };
  }

  function get(id: string): ItemDetail {
    return detail(itemRow(store, parse(idSchema, id)));
  }

  /** `get` with each commit ref resolved across the workspace's repositories (see `Ref.commit`). */
  async function getResolved(id: string): Promise<ItemDetail> {
    return withCommits(get(id));
  }

  /** Resolves the commit refs of an item detail that was just read. */
  async function withCommits(item: ItemDetail): Promise<ItemDetail> {
    if (!item.refs.some((r) => r.type === "commit")) return item;
    return { ...item, refs: await refs.resolve(refs.commitSources(projectRow(store, item.projectId)), item.refs) };
  }

  /**
   * Commits related to an item, newest first: its resolvable commit refs (source 'ref') and the
   * commits whose message mentions the item id that are not attached yet (source 'discovered'),
   * read from every repository of the workspace (see `refs.commitSources`), each tagged with the
   * project it came from. `limit` commits are walked per repository. Commit refs whose sha is in no
   * repository are left out; `getResolved` reports them.
   */
  async function commits(id: string, options: FindOptions = {}): Promise<ItemCommit[]> {
    const { limit } = parse(itemCommitsSchema, { id, limit: options.limit });
    const item = get(id);
    const sources = refs.commitSources(projectRow(store, item.projectId));
    const [attached, found] = await Promise.all([
      refs.resolve(sources, item.refs),
      Promise.all(sources.map((s) => findCommitsMentioning(s.path, item.key ? [item.id, item.key] : [item.id], limit === undefined ? {} : { limit }))),
    ]);
    const out: ItemCommit[] = [];
    const seen = new Set<string>();
    for (const ref of attached) {
      if (ref.type !== "commit" || !ref.commit || seen.has(ref.commit.sha)) continue;
      seen.add(ref.commit.sha);
      out.push({ ...ref.commit, source: "ref", refId: ref.id });
    }
    found.forEach((list, i) => {
      const { id: projectId, name: projectName, path: projectPath } = sources[i]!;
      for (const { itemId: _, partial: _part, trailer: _trailer, ...c } of list) {
        if (seen.has(c.sha)) continue;
        seen.add(c.sha);
        out.push({ ...c, projectId, projectName, projectPath, source: "discovered", refId: null });
      }
    });
    // Stable: equal dates keep the item's own project first.
    return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }

  /**
   * The commit index for a project: per item, how many commits relate to it and the newest, and the
   * project's newest related commits. One walk per repository of the workspace (cached until HEAD
   * moves, see git.ts) matches every item id at once; attached commit refs are resolved and counted
   * with them. Like `commits`, only `limit` commits per repository are walked.
   */
  /**
   * Every commit related to the project's items (attached refs that resolve, mentions by id or key), newest first.
   * `partials`, when given, is filled with `<sha> <item id>` for each mention the message marks `(part)`
   * (mentions.ts) and that is not also attached to the item: such a commit never finishes the item.
   */
  async function relatedCommits(project: ProjectRow, limit?: number, partials?: Set<string>): Promise<ProjectRecentCommit[]> {
    // Mentions by id or by key (SLT-42), both mapped back to the id.
    const owners = new Map<string, string>();
    for (const r of db.prepare(`${ITEM_SELECT} WHERE i.project_id = ?`).all(project.id) as unknown as ItemRow[]) {
      owners.set(r.id, r.id);
      const key = itemKey(r.project_key ?? null, r.number);
      if (key) owners.set(key, r.id);
    }
    if (owners.size === 0) return [];
    const ids = [...owners.keys()];
    const refRows = db
      .prepare("SELECT r.* FROM refs r JOIN items i ON i.id = r.item_id WHERE i.project_id = ? AND r.type = 'commit'")
      .all(project.id) as unknown as RefRow[];
    const sources = refs.commitSources(project);
    const [attached, found] = await Promise.all([
      refs.resolve(sources, refRows.map(toRef)),
      Promise.all(sources.map((s) => findCommitsMentioning(s.path, ids, limit === undefined ? {} : { limit }))),
    ]);

    const commits = new Map<string, ProjectRecentCommit>();
    const add = (itemId: string, c: Omit<ProjectRecentCommit, "itemIds">) => {
      const known = commits.get(c.sha);
      if (!known) commits.set(c.sha, { ...c, itemIds: [itemId] });
      else if (!known.itemIds.includes(itemId)) known.itemIds.push(itemId);
    };
    const pinned = new Set<string>();
    for (const ref of attached) {
      if (!ref.commit) continue;
      add(ref.itemId, ref.commit);
      pinned.add(`${ref.commit.sha} ${ref.itemId}`);
    }
    found.forEach((list, i) => {
      const { id: projectId, name: projectName, path: projectPath } = sources[i]!;
      for (const { itemId, partial, trailer, ...c } of list) {
        const owner = owners.get(itemId)!;
        const at = `${c.sha} ${owner}`;
        add(owner, { ...c, projectId, projectName, projectPath });
        // A commit can name an item by id and by key. A `(part)` on one is lifted by a plain `slate:`
        // line naming the other, as for one token, but not by the other standing only in the text.
        if (partial) {
          if (!pinned.has(at)) partials?.add(at);
        } else if (trailer) {
          pinned.add(at);
          partials?.delete(at);
        }
      }
    });
    return [...commits.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }

  /**
   * The commit index for a project: per item, how many commits relate to it and the newest, and the
   * project's newest related commits. One walk per repository of the workspace (cached until HEAD
   * moves, see git.ts) matches every item id at once; attached commit refs are resolved and counted
   * with them. Like `commits`, only `limit` commits per repository are walked.
   */
  async function projectCommits(projectId: string, options: { limit?: number; recent?: number } = {}): Promise<ProjectCommits> {
    const { limit, recent = 5 } = parse(projectCommitsSchema, { projectId, ...options });
    const newest = await relatedCommits(projectRow(store, projectId), limit);
    const items: Record<string, ItemCommitSummary> = {};
    for (const c of newest) {
      for (const id of c.itemIds) {
        const known = items[id];
        if (known) known.count += 1;
        else items[id] = { count: 1, last: { sha: c.sha, shortSha: c.shortSha, date: c.date } };
      }
    }
    return { items, recent: newest.slice(0, recent) };
  }

  /**
   * Git-driven moves for a project with `gitTransitions` on: a not-started item with a related commit
   * moves to the first active column; an active item with a related commit on the project
   * repository's default branch moves to the first review column. A commit that marks its mention
   * `(part)` starts an item like any other but never sends it to review. Review and done items are
   * left alone, and nothing moves backwards. Returns what moved. A no-op when the setting is off.
   */
  async function syncFromGit(projectId: string): Promise<{ id: string; key: string | null; from: string; to: string }[]> {
    const project = projectRow(store, projectId);
    if (project.git_transitions !== 1) return [];
    const partials = new Set<string>();
    const commits = await relatedCommits(project, undefined, partials);
    if (commits.length === 0) return [];
    const landed = await defaultBranchShas(project.path);
    const statuses = effectiveStatuses(store, projectId);
    const firstOf = (kind: StatusKind) => statuses.find((s) => s.kind === kind) ?? null;
    const active = firstOf("active");
    const review = firstOf("review");
    const byItem = new Map<string, ProjectRecentCommit[]>();
    for (const c of commits) for (const id of c.itemIds) byItem.set(id, [...(byItem.get(id) ?? []), c]);
    const moved: { id: string; key: string | null; from: string; to: string }[] = [];
    for (const [id, related] of byItem) {
      const row = db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(id) as ItemRow | undefined;
      if (!row) continue;
      const kind = statuses.find((s) => s.key === row.status)?.kind;
      const onDefault = related.some((c) => landed.has(c.sha) && !partials.has(`${c.sha} ${id}`));
      const to = kind === "backlog" ? (onDefault && review ? review : active) : kind === "active" && onDefault ? review : null;
      if (!to || to.key === row.status) continue;
      movedBy("slate", () => move({ id, status: to.key }));
      moved.push({ id, key: itemKey(row.project_key ?? null, row.number), from: row.status, to: to.key });
    }
    return moved;
  }

  /** Open blockers of every item in a project, in one query, keyed by the blocked item's id. */
  function openBlockers(projectId: string): Map<string, ItemSummary["blockedBy"]> {
    const rows = db
      .prepare(
        `SELECT l.to_id, b.id, b.title FROM item_links l
         JOIN items t ON t.id = l.to_id JOIN items b ON b.id = l.from_id
         WHERE t.project_id = ? AND l.kind = 'blocks' AND b.completed_at IS NULL
         ORDER BY l.created_at, l.rowid`,
      )
      .all(projectId) as { to_id: string; id: string; title: string }[];
    const out = new Map<string, ItemSummary["blockedBy"]>();
    for (const r of rows) {
      const list = out.get(r.to_id);
      if (list) list.push({ id: r.id, title: r.title });
      else out.set(r.to_id, [{ id: r.id, title: r.title }]);
    }
    return out;
  }

  function summary(row: ItemRow, blockedBy: ItemSummary["blockedBy"], { questions = 0, findings = 0 }: { questions?: number | undefined; findings?: number | undefined } = {}, now = ctx.now()): ItemSummary {
    const refCount = (db.prepare("SELECT count(*) AS n FROM refs WHERE item_id = ?").get(row.id) as { n: number }).n;
    const checklist = progressIn(row.details);
    return {
      id: row.id,
      key: itemKey(row.project_key ?? null, row.number),
      claim: claimOf(row, now),
      title: row.title,
      status: row.status,
      milestone: row.milestone,
      priority: row.priority,
      tags: JSON.parse(row.tags) as string[],
      refCount,
      ...(checklist && { checklist }),
      ...(questions > 0 ? { openQuestions: questions } : {}),
      ...(findings > 0 ? { openFindings: findings } : {}),
      blocked: blockedBy.length > 0,
      blockedBy,
      revision: row.revision,
    };
  }

  /** Appends a milestone to the project's ordered list if it is not there yet. */
  function useMilestone(project: ProjectRow, milestone: string | null | undefined): void {
    if (!milestone) return;
    const current = db.prepare("SELECT milestones FROM projects WHERE id = ?").get(project.id) as { milestones: string };
    const list = JSON.parse(current.milestones) as string[];
    if (list.includes(milestone)) return;
    db.prepare("UPDATE projects SET milestones = ?, updated_at = ? WHERE id = ?").run(JSON.stringify([...list, milestone]), ctx.now(), project.id);
    ctx.emit("project.updated", { workspaceId: project.workspace_id, projectId: project.id, id: project.id });
  }

  function conflict(row: ItemRow, expected: number): SlateError {
    return new SlateError("conflict", `item ${row.id} is at revision ${row.revision}, not ${expected}; reload and retry`, {
      item: detail(row),
    });
  }

  function insert(project: ProjectRow, fields: z.output<typeof itemFieldsSchema>, restored: Restored = {}): string {
    const statuses = effectiveStatuses(store, project.id);
    const status = fields.status ? requireStatus(statuses, fields.status) : statuses.find((s) => s.isDefault)!;
    const place = toPlace(fields.placement) ?? { position: "bottom" as const };
    useMilestone(project, fields.milestone);
    const id = restored.id ?? ctx.newId();
    const revision = restored.revision ?? 1;
    const now = ctx.now();
    const stmt = db.prepare(
      `INSERT INTO items (id, project_id, title, details, status, sort_key, milestone, priority, tags, revision, created_at, updated_at, completed_at, number)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const number = takeItemNumber(store, project.id);
    writeWithKey(
      ctx,
      project.id,
      status.key,
      () => keyFor(ctx, project.id, status.key, place, null),
      (key) =>
        stmt.run(
          id,
          project.id,
          fields.title,
          fields.details ?? null,
          status.key,
          key,
          fields.milestone ?? null,
          fields.priority ?? 0,
          JSON.stringify(fields.tags ?? []),
          revision,
          now,
          now,
          status.kind === "done" ? (restored.completedAt ?? now) : null,
          number,
        ),
    );
    recordMove(ctx, { id, projectId: project.id }, null, status, now);
    ctx.emit("item.created", { workspaceId: project.workspace_id, projectId: project.id, id, revision });
    for (const ref of fields.refs ?? []) refs.add({ itemId: id, ...ref });
    for (const blocker of fields.blockedBy ?? []) links.add({ fromId: resolveItemId(store, blocker, project.id), toId: id, kind: "blocks" });
    return id;
  }

  function create(input: ItemCreateInput): ItemDetail {
    const fields = parse(itemCreateSchema, input);
    return store.tx(() => get(insert(projectRow(store, fields.projectId), fields)));
  }

  /**
   * Creates an item that keeps the id, revision and completion time it had elsewhere, for loading a
   * board file into another store. The id must not exist yet.
   */
  function restore(projectId: string, input: Omit<ItemCreateInput, "projectId">, restored: Restored): ItemDetail {
    const fields = parse(itemFieldsSchema, input);
    if (restored.id !== undefined) parse(idSchema, restored.id);
    return store.tx(() => {
      if (restored.id !== undefined && db.prepare("SELECT 1 FROM items WHERE id = ?").get(restored.id)) {
        throw invalid(`an item with id ${restored.id} already exists`);
      }
      return get(insert(projectRow(store, projectId), fields, restored));
    });
  }

  /**
   * For a board file just applied, by which the item is what it was at `revision` elsewhere: it takes that number, or two
   * machines that hold the same item would each raise it in turn.
   */
  function setRevision(id: string, revision: number): void {
    if (db.prepare("UPDATE items SET revision = ?1 WHERE id = ?2 AND revision <> ?1").run(revision, id).changes === 0) return;
    const project = projectRow(store, itemRow(store, id).project_id);
    ctx.emit("item.updated", { workspaceId: project.workspace_id, projectId: project.id, id, revision });
  }

  function createMany(input: ItemCreateManyInput): ItemDetail[] {
    const { projectId, items } = parse(itemCreateManySchema, input);
    return store.tx(() => {
      const project = projectRow(store, projectId);
      return items.map((fields) => insert(project, fields)).map(get);
    });
  }

  function update(input: ItemUpdateInput): ItemDetail {
    const parsed = parse(itemUpdateSchema, input);
    parsed.id = resolveItemId(store, parsed.id);
    return store.tx(() => {
      const row = itemRow(store, parsed.id);
      if (parsed.expectedRevision !== undefined && parsed.expectedRevision !== row.revision) throw conflict(row, parsed.expectedRevision);
      const sets: string[] = [];
      const params: (string | number | null)[] = [];
      const set = (column: string, value: string | number | null) => {
        sets.push(`${column} = ?`);
        params.push(value);
      };
      if (parsed.title !== undefined) set("title", parsed.title);
      if (parsed.details !== undefined) set("details", parsed.details);
      if (parsed.priority !== undefined) set("priority", parsed.priority);
      if (parsed.tags !== undefined) set("tags", JSON.stringify(parsed.tags));
      if (parsed.milestone !== undefined) {
        set("milestone", parsed.milestone);
        useMilestone(projectRow(store, row.project_id), parsed.milestone);
      }
      if (sets.length === 0) return detail(row);
      const { revision } = db
        .prepare(`UPDATE items SET ${sets.join(", ")}, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING revision`)
        .get(...params, ctx.now(), row.id) as { revision: number };
      const project = projectRow(store, row.project_id);
      ctx.emit("item.updated", { workspaceId: project.workspace_id, projectId: project.id, id: row.id, revision });
      return get(row.id);
    });
  }

  /**
   * Moves an item (section 3 ordering and completion). With `commit` the destination must be a done
   * kind: the sha is resolved in the workspace's repositories first, the item's project first (async;
   * `invalid_argument` when none has it), and attached as a commit ref in the same transaction as the move, unless already attached.
   */
  function move(input: ItemMoveInput & { commit?: undefined }): ItemDetail;
  function move(input: ItemMoveInput & { commit: string }): Promise<ItemDetail>;
  function move(input: ItemMoveInput): ItemDetail | Promise<ItemDetail>;
  function move(input: ItemMoveInput): ItemDetail | Promise<ItemDetail> {
    // With a commit the call is async throughout, so even a validation error is a rejection.
    if (input.commit === undefined) return moveNow(parse(itemMoveSchema, input), null);
    return moveWithCommit(input);
  }

  async function moveWithCommit(input: ItemMoveInput): Promise<ItemDetail> {
    const parsed = parse(itemMoveSchema, input);
    parsed.id = resolveItemId(store, parsed.id);
    const sha = parsed.commit!;
    const row = itemRow(store, parsed.id);
    const target = requireStatus(effectiveStatuses(store, row.project_id), parsed.status ?? row.status);
    if (target.kind !== "done") {
      throw invalid(`commit is only recorded when moving into a done column; '${target.key}' is a ${target.kind} column. Use attach_ref to attach a commit without finishing the item`);
    }
    const project = projectRow(store, row.project_id);
    const sources = refs.commitSources(project);
    const found = await refs.findCommit(sources, sha);
    if (!found) {
      const paths = sources.map((s) => s.path);
      const where =
        paths.length === 0 ? `any git repository: ${project.name} has none, and no other project of its workspace has one` : paths.length === 1 ? `the git repository at ${paths[0]}` : `any git repository of the workspace (${paths.join(", ")})`;
      throw invalid(`commit ${sha} was not found in ${where}`, { commit: sha, path: project.path, paths });
    }
    return withCommits(moveNow(parsed, found.sha));
  }

  function moveNow(parsed: z.output<typeof itemMoveSchema>, commitSha: string | null): ItemDetail {
    parsed.id = resolveItemId(store, parsed.id);
    const place = toPlace(parsed.placement);
    return store.tx(() => {
      const row = itemRow(store, parsed.id);
      if (parsed.expectedRevision !== undefined && parsed.expectedRevision !== row.revision) throw conflict(row, parsed.expectedRevision);
      const statuses = effectiveStatuses(store, row.project_id);
      const target = requireStatus(statuses, parsed.status ?? row.status);
      if (commitSha && target.kind !== "done") throw invalid(`commit is only recorded when moving into a done column`);
      if (commitSha) attachCommit(row.id, commitSha);
      const changesStatus = target.key !== row.status;
      if (!changesStatus && !place) return detail(row);
      const now = ctx.now();
      const { workspace_id: workspaceId } = projectRow(store, row.project_id);
      const from = statuses.find((s) => s.key === row.status);
      writeWithKey(
        ctx,
        row.project_id,
        target.key,
        () => keyFor(ctx, row.project_id, target.key, place ?? { position: "bottom" }, row.id),
        (key) => putInColumn(ctx, row, workspaceId, from, target, key, now),
      );
      const moved = get(row.id);
      const warning = target.kind === "done" && from?.kind !== "done" ? leftOpen(moved.checklist, moved.thread?.openQuestions ?? 0, reviewsLeft(store, row.id, now)) : null;
      // The move goes through: a point, a question or a finding may no longer apply. It is said to who moved it.
      return warning ? { ...moved, warning } : moved;
    });
  }

  /** The points of the checklist in an item's details. */
  function checklist(id: string): Checklist {
    const item = get(resolveItemId(store, parse(idSchema, id)));
    const points = pointsOf(item.details ?? "");
    return { id: item.id, key: item.key, title: item.title, revision: item.revision, done: points.filter((p) => p.done).length, total: points.length, points };
  }

  /** Ticks one point, or unticks it, in the details as they are by now: the rest of them stays as someone else just wrote it. */
  function tick(input: ChecklistTickInput): Checklist {
    const { text, under, done, ...parsed } = parse(checklistTickSchema, input);
    const id = resolveItemId(store, parsed.id);
    return store.tx(() => {
      const item = get(id);
      const next = setPoint(item.details ?? "", { text, under, done });
      const name = item.key ?? item.id;
      if ("missing" in next) throw new SlateError("not_found", `nothing changed in ${name}: ${next.missing}`);
      if ("unsure" in next) throw invalid(`nothing changed in ${name}: ${next.unsure}`);
      if (next.content !== (item.details ?? "")) update({ id, details: next.content });
      return checklist(id);
    });
  }

  /** Attaches a commit ref for a full sha unless one with that sha (or an abbreviation of it) is already there. */
  function attachCommit(itemId: string, sha: string): void {
    const already = refs.forItem(itemId).some((r) => r.type === "commit" && sha.startsWith(r.target));
    if (!already) refs.add({ itemId, type: "commit", target: sha });
  }

  function remove(id: string): void {
    parse(idSchema, id);
    store.tx(() => {
      const row = itemRow(store, id);
      const project = projectRow(store, row.project_id);
      db.prepare("DELETE FROM items WHERE id = ?").run(row.id);
      ctx.emit("item.deleted", { workspaceId: project.workspace_id, projectId: project.id, id: row.id });
    });
  }

  function list(input: ItemListInput = {}): Item[] {
    const f = parse(itemListSchema, input);
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (f.projectId) {
      where.push("i.project_id = ?");
      params.push(projectRow(store, f.projectId).id);
    }
    if (f.workspaceId) {
      where.push("p.workspace_id = ?");
      params.push(workspaceRow(store, f.workspaceId).id);
    }
    if (f.status) {
      where.push("i.status = ?");
      params.push(f.status);
    }
    if (f.milestone) {
      where.push("i.milestone = ?");
      params.push(f.milestone);
    }
    if (f.tag) {
      where.push("EXISTS (SELECT 1 FROM json_each(i.tags) WHERE value = ?)");
      params.push(f.tag);
    }
    if (f.q) {
      const like = `%${f.q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      // A key (SLT-42) or a bare number finds that item too.
      where.push("(lower(i.title) LIKE ? ESCAPE '\\' OR lower(coalesce(i.details, '')) LIKE ? ESCAPE '\\' OR upper(p.key || '-' || i.number) = upper(?) OR i.number = ?)");
      params.push(like, like, f.q.trim(), /^\d{1,9}$/.test(f.q.trim()) ? Number(f.q.trim()) : -1);
    }
    if (!f.includeDone && !f.status) where.push("i.completed_at IS NULL");
    const sql = `${ITEM_SELECT}
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY i.updated_at DESC, i.id LIMIT ?`;
    params.push(f.limit ?? DEFAULT_LIST_LIMIT);
    return (db.prepare(sql).all(...params) as unknown as ItemRow[]).map(toItem);
  }

  /** What is current of the messages on the project, beside what starts work there. */
  function news(projectId: string): { projectMessages?: ProjectNews } {
    const found = projectNews(store, projectId, ctx.now());
    return found ? { projectMessages: found } : {};
  }

  function columnRows(projectId: string, status: string): ItemRow[] {
    return db.prepare(`${ITEM_SELECT} WHERE i.project_id = ? AND i.status = ? ORDER BY i.sort_key`).all(projectId, status) as unknown as ItemRow[];
  }

  function board(input: ItemBoardInput): Board {
    const { projectId, includeDone } = parse(itemBoardSchema, input);
    const project = projectRow(store, projectId);
    const blockers = openBlockers(projectId);
    const questions = openQuestions(store, project.id);
    const findings = openFindings(store, project.id);
    const columns = effectiveStatuses(store, projectId).map((status) => {
      const rows = columnRows(projectId, status.key);
      const visible = status.kind === "done" && !includeDone ? [] : rows;
      return { ...status, count: rows.length, items: visible.map((row) => summary(row, blockers.get(row.id) ?? [], { questions: questions.get(row.id), findings: findings.get(row.id) })) };
    });
    return { project: toProject(project), columns, ...news(project.id) };
  }

  /**
   * Active columns by position, then backlog columns; first unblocked item by sort_key. With
   * `milestone` only items in that milestone count (`null`: items without one); an unknown
   * milestone finds nothing.
   */
  function next(projectId: string, options: ItemNextOptions = {}): NextResult {
    const { milestone, claimant } = parse(itemNextSchema, { projectId, ...options });
    const now = ctx.now();
    const said = news(projectRow(store, projectId).id);
    const statuses = effectiveStatuses(store, projectId);
    const ordered = [...statuses.filter((s) => s.kind === "active"), ...statuses.filter((s) => s.kind === "backlog")];
    let skippedBlocked = 0;
    let skippedClaimed = 0;
    for (const status of ordered) {
      for (const row of columnRows(projectId, status.key)) {
        if (milestone !== undefined && row.milestone !== milestone) continue;
        if (isBlocked(store, row.id)) {
          skippedBlocked++;
          continue;
        }
        // Someone else's live claim: theirs to finish. Without a claimant, every live claim counts.
        const claim = claimOf(row, now);
        if (claim && claim.by !== claimant) {
          skippedClaimed++;
          continue;
        }
        return { item: detail(row), skippedBlocked, skippedClaimed, ...said };
      }
    }
    return { item: null, skippedBlocked, skippedClaimed, ...said };
  }

  /**
   * Claims an item for `by` (a worktree path, a session id) for `minutes` (default 120). Renewing your own
   * claim extends it; another live claim fails with `claimed` unless `force`. Claims do not bump the
   * revision: they are about who works on the item, not its content.
   */
  function claim(input: ItemClaimInput): ItemDetail {
    const parsed = parse(itemClaimSchema, input);
    return store.tx(() => {
      const row = itemRow(store, parsed.id);
      const held = claimOf(row, ctx.now());
      if (held && held.by !== parsed.by && !parsed.force) {
        throw new SlateError("claimed", `${itemKey(row.project_key ?? null, row.number) ?? row.id} is claimed by ${held.by} until ${held.until}`, { claim: held });
      }
      const until = new Date(Date.parse(ctx.now()) + (parsed.minutes ?? DEFAULT_CLAIM_MINUTES) * 60_000).toISOString();
      db.prepare("UPDATE items SET claimed_by = ?, claimed_until = ? WHERE id = ?").run(parsed.by, until, row.id);
      const project = projectRow(store, row.project_id);
      ctx.emit("item.updated", { workspaceId: project.workspace_id, projectId: project.id, id: row.id, revision: row.revision });
      return { ...get(row.id), ...news(project.id) };
    });
  }

  /** Drops the claim; only its holder may, unless `force`. Releasing an unclaimed item is a no-op. */
  function release(input: ItemReleaseInput): ItemDetail {
    const parsed = parse(itemReleaseSchema, input);
    return store.tx(() => {
      const row = itemRow(store, parsed.id);
      const held = claimOf(row, ctx.now());
      if (held && parsed.by !== undefined && held.by !== parsed.by && !parsed.force) {
        throw new SlateError("claimed", `the claim belongs to ${held.by}; pass force to drop it`, { claim: held });
      }
      if (row.claimed_by !== null) {
        db.prepare("UPDATE items SET claimed_by = NULL, claimed_until = NULL WHERE id = ?").run(row.id);
        const project = projectRow(store, row.project_id);
        ctx.emit("item.updated", { workspaceId: project.workspace_id, projectId: project.id, id: row.id, revision: row.revision });
      }
      return get(row.id);
    });
  }

  return { list, board, get, getResolved, withCommits, commits, relatedCommits, projectCommits, syncFromGit, create, createMany, restore, setRevision, update, checklist, tick, move, remove, next, claim, release };
}

export type ItemService = ReturnType<typeof createItemService>;
