import { invalid } from "../errors.js";
import { idSchema } from "../schemas.js";
import type { ItemDetail, Status } from "../types.js";
import { type BoardFileColumn, type BoardFileDocument, type BoardFileItem, type BoardFileRef, parseBoard } from "./board-format.js";
import { isArtifactId } from "../keys.js";
import { type Ctx, parse } from "./context.js";
import type { ItemService } from "./items.js";
import type { LinkService } from "./links.js";
import type { ProjectService } from "./projects.js";
import type { RefService } from "./refs.js";
import { effectiveStatuses, projectRow } from "./rows.js";
import type { StatusService } from "./statuses.js";

export interface ImportOptions {
  /** Compute the result without changing anything. */
  dryRun?: boolean;
  /** Delete items, columns and milestones of the project that the file does not have. */
  prune?: boolean;
  /** Apply items that changed on the board since the file was exported instead of reporting conflicts. */
  force?: boolean;
}

export interface ImportedItem {
  id: string;
  title: string;
}

export interface ImportResult {
  dryRun: boolean;
  created: ImportedItem[];
  updated: (ImportedItem & { fields: string[] })[];
  moved: (ImportedItem & { from: string; to: string })[];
  reordered: number;
  deleted: ImportedItem[];
  conflicts: (ImportedItem & { line: number; boardRevision: number; fileRevision: number })[];
  linksAdded: number;
  linksRemoved: number;
  columnsChanged: boolean;
  milestonesChanged: boolean;
  descriptionChanged: boolean;
  warnings: string[];
}

const ROLLBACK = Symbol("dry run");

function sameColumns(a: Status[], b: BoardFileColumn[]): boolean {
  return (
    a.length === b.length &&
    a.every((s, i) => s.key === b[i]!.key && s.label === b[i]!.label && s.kind === b[i]!.kind && s.isDefault === b[i]!.isDefault)
  );
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && sameList([...a].sort(), [...b].sort());
}

/** A blank label is none: the file cannot tell them apart. */
function sameRefs(a: Omit<BoardFileRef, "line">[], b: Omit<BoardFileRef, "line">[]): boolean {
  return a.length === b.length && a.every((r, i) => r.type === b[i]!.type && r.target === b[i]!.target && (r.label || null) === (b[i]!.label || null));
}

/** Positions in `sequence` to keep in place: a longest increasing subsequence, so the fewest items move. */
function keepInPlace(sequence: number[]): Set<number> {
  const tails: number[] = [];
  const prev = new Array<number>(sequence.length).fill(-1);
  for (let i = 0; i < sequence.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sequence[tails[mid]!]! < sequence[i]!) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
  }
  const keep = new Set<number>();
  for (let i = tails.at(-1) ?? -1; i >= 0; i = prev[i]!) keep.add(sequence[i]!);
  return keep;
}

export function createImportService(
  ctx: Ctx,
  projects: ProjectService,
  statuses: StatusService,
  items: ItemService,
  refs: RefService,
  links: LinkService,
) {
  const { store } = ctx;
  const db = store.db;

  function setColumns(projectId: string, columns: BoardFileColumn[]): void {
    statuses.setForScope({
      scope: { type: "project", id: projectId },
      statuses: columns.map((c, position) => ({ key: c.key, label: c.label, kind: c.kind, isDefault: c.isDefault, position })),
    });
  }

  /**
   * The entry's refs as the board can hold them: an artifact by its id, once. The file does not carry artifacts, so one
   * may not be on this machine: its id is kept all the same, or this board's next export would drop the ref and take it
   * from the board that has the artifact. What names no artifact, is no id (a mistyped key) and is not on the item
   * already (`held`) is skipped.
   */
  function usableRefs(entry: BoardFileItem, project: { key: string | null }, held: { type: string; target: string }[]): { wanted: BoardFileRef[]; warnings: string[] } {
    const wanted: BoardFileRef[] = [];
    const warnings: string[] = [];
    for (const ref of entry.refs) {
      if (ref.type !== "artifact") {
        wanted.push(ref);
        continue;
      }
      const found = refs.findArtifact(ref.target, project);
      const target = found ?? ref.target;
      if (wanted.some((w) => w.type === "artifact" && w.target === target)) continue;
      if (!found) {
        const kept = isArtifactId(target) || held.some((h) => h.type === "artifact" && h.target === target);
        const name = `artifact ${ref.target}${ref.label ? ` (${ref.label})` : ""}`;
        warnings.push(`line ${ref.line}: ${name} is not on this machine; ref ${kept ? "kept without its artifact" : "skipped"}`);
        if (!kept) continue;
      }
      wanted.push({ ...ref, target });
    }
    return { wanted, warnings };
  }

  /** Replaces an item's refs with `wanted`, in order, when they differ. Returns whether anything changed. */
  function syncRefs(item: ItemDetail, wanted: BoardFileRef[]): boolean {
    if (sameRefs(item.refs, wanted)) return false;
    for (const ref of item.refs) refs.remove(ref.id);
    const base = Date.parse(ctx.now());
    wanted.forEach((ref, i) => refs.add({ itemId: item.id, type: ref.type, target: ref.target, label: ref.label }, { createdAt: new Date(base + i).toISOString() }));
    return true;
  }

  function run(projectId: string, doc: BoardFileDocument, options: ImportOptions): ImportResult {
    const result: ImportResult = {
      dryRun: options.dryRun === true,
      created: [],
      updated: [],
      moved: [],
      reordered: 0,
      deleted: [],
      conflicts: [],
      linksAdded: 0,
      linksRemoved: 0,
      columnsChanged: false,
      milestonesChanged: false,
      descriptionChanged: false,
      warnings: [],
    };
    const project = projects.get(projectId);
    if (doc.project !== null && doc.project !== project.name) {
      result.warnings.push(`the file is for project '${doc.project}'; importing into '${project.name}'`);
    }

    // Columns: the file's, in its order, followed by those the project has that the file does not
    // and that still hold items (until prune). Empty ones go.
    const current = effectiveStatuses(store, projectId);
    const holdsItems = db.prepare("SELECT 1 FROM items WHERE project_id = ? AND status = ? LIMIT 1");
    const extraColumns = current
      .filter((s) => !doc.columns.some((c) => c.key === s.key) && holdsItems.get(projectId, s.key))
      .map((s) => ({ key: s.key, label: s.label, kind: s.kind, isDefault: false }));
    for (const extra of extraColumns) {
      if (doc.columns.some((c) => c.label === extra.label)) {
        throw invalid(`the board's column '${extra.key}' and the file's share the label '${extra.label}'; rename one, or import with prune`);
      }
    }
    const wantedColumns = [...doc.columns, ...extraColumns];
    if (!sameColumns(current, wantedColumns)) {
      setColumns(projectId, wantedColumns);
      result.columnsChanged = true;
    }

    if (doc.description !== undefined && (doc.description ?? null) !== project.description) {
      projects.update({ id: projectId, description: doc.description });
      result.descriptionChanged = true;
    }
    const milestones = [...doc.milestones, ...project.milestones.filter((m) => !doc.milestones.includes(m))];
    if (!sameList(milestones, project.milestones)) {
      projects.update({ id: projectId, milestones });
      result.milestonesChanged = true;
    }

    const columns = effectiveStatuses(store, projectId);
    const firstDone = columns.find((c) => c.kind === "done");
    const defaultColumn = columns.find((c) => c.isDefault)!;

    // Where each file item lands: its section's column, unless its checkbox says otherwise.
    const placed: { entry: BoardFileItem; section: string; target: Status }[] = [];
    for (const section of doc.sections) {
      for (const entry of section.items) {
        const sectionColumn = columns.find((c) => c.key === section.column.key)!;
        let target = sectionColumn;
        if (entry.checked && sectionColumn.kind !== "done") {
          if (!firstDone) throw invalid(`line ${entry.line}: the item is ticked but the board has no done column`, { line: entry.line });
          target = firstDone;
        } else if (!entry.checked && sectionColumn.kind === "done") {
          target = defaultColumn;
        }
        placed.push({ entry, section: section.column.key, target });
      }
    }

    // Items that exist must belong to this project.
    for (const { entry } of placed) {
      if (!entry.id) continue;
      const row = db.prepare("SELECT project_id FROM items WHERE id = ?").get(entry.id) as { project_id: string } | undefined;
      if (row && row.project_id !== projectId) {
        throw invalid(`line ${entry.line}: item ${entry.id} belongs to another project`, { line: entry.line, id: entry.id });
      }
    }

    // Create, update and move. `applied` maps file items to the board item ids they now are.
    const applied = new Map<BoardFileItem, string>();
    const conflicted = new Set<string>();
    for (const { entry, target } of placed) {
      const fields = {
        title: entry.title,
        details: entry.details,
        milestone: entry.milestone,
        priority: entry.priority,
        tags: entry.tags,
      };
      const existing = entry.id ? (db.prepare("SELECT 1 FROM items WHERE id = ?").get(entry.id) ? items.get(entry.id) : null) : null;
      const { wanted, warnings } = usableRefs(entry, project, existing?.refs ?? []);

      if (!existing) {
        const completedAt = entry.completedOn ? `${entry.completedOn}T00:00:00.000Z` : undefined;
        const created = entry.id
          ? items.restore(projectId, { ...fields, status: target.key }, { id: entry.id, revision: entry.revision ?? 1, ...(completedAt ? { completedAt } : {}) })
          : items.restore(projectId, { ...fields, status: target.key }, completedAt ? { completedAt } : {});
        syncRefs(created, wanted);
        result.warnings.push(...warnings);
        applied.set(entry, created.id);
        result.created.push({ id: created.id, title: created.title });
        continue;
      }

      const changed: string[] = [];
      if (existing.title !== fields.title) changed.push("title");
      if ((existing.details ?? null) !== fields.details) changed.push("details");
      if (existing.milestone !== fields.milestone) changed.push("milestone");
      if (existing.priority !== fields.priority) changed.push("priority");
      if (!sameList(existing.tags, fields.tags)) changed.push("tags");
      const refsChanged = !sameRefs(existing.refs, wanted);
      const linksChanged =
        !sameSet(existing.links.blockedBy.map((l) => l.id), entry.blockedBy) || !sameSet(existing.links.relates.map((l) => l.id), entry.relates);
      const statusChanged = existing.status !== target.key;
      const differs = changed.length > 0 || refsChanged || linksChanged || statusChanged;

      if (differs && !options.force && entry.revision !== null && existing.revision > entry.revision) {
        conflicted.add(existing.id);
        result.conflicts.push({ id: existing.id, title: existing.title, line: entry.line, boardRevision: existing.revision, fileRevision: entry.revision });
        continue;
      }
      applied.set(entry, existing.id);
      result.warnings.push(...warnings);
      if (changed.length > 0) {
        const update: Record<string, unknown> = { id: existing.id };
        for (const field of changed) update[field] = fields[field as keyof typeof fields];
        items.update(update as never);
      }
      if (refsChanged) syncRefs(items.get(existing.id), wanted);
      if (changed.length > 0 || refsChanged) result.updated.push({ id: existing.id, title: entry.title, fields: refsChanged ? [...changed, "refs"] : changed });
      if (statusChanged) {
        items.move({ id: existing.id, status: target.key });
        result.moved.push({ id: existing.id, title: entry.title, from: existing.status, to: target.key });
      }
    }

    syncLinks(applied, conflicted, result);
    reorder(placed, applied, result);

    if (options.prune) {
      const kept = new Set([...applied.values(), ...conflicted]);
      const rows = db.prepare("SELECT id, title FROM items WHERE project_id = ? ORDER BY sort_key").all(projectId) as { id: string; title: string }[];
      for (const row of rows) {
        if (kept.has(row.id)) continue;
        items.remove(row.id);
        result.deleted.push(row);
      }
      if (extraColumns.length > 0) {
        setColumns(projectId, doc.columns);
        result.columnsChanged = true;
      }
      const inUse = (
        db.prepare("SELECT DISTINCT milestone FROM items WHERE project_id = ? AND milestone IS NOT NULL").all(projectId) as { milestone: string }[]
      ).map((r) => r.milestone);
      const pruned = [...doc.milestones, ...inUse.filter((m) => !doc.milestones.includes(m))];
      if (!sameList(pruned, projects.get(projectId).milestones)) {
        projects.update({ id: projectId, milestones: pruned });
        result.milestonesChanged = true;
      }
    }
    return result;
  }

  /**
   * Links follow the file for the items it applied. A blocks link belongs to the blocked item's
   * 'blocked by' list; a relates link exists when either end lists it. Links that touch a conflicted
   * item are left alone.
   */
  function syncLinks(applied: Map<BoardFileItem, string>, conflicted: Set<string>, result: ImportResult): void {
    const appliedIds = new Set(applied.values());
    const exists = (id: string) => db.prepare("SELECT 1 FROM items WHERE id = ?").get(id) !== undefined;
    const wantBlocks = new Set<string>();
    const wantRelates = new Set<string>();
    const pair = (a: string, b: string) => (a < b ? `${a} ${b}` : `${b} ${a}`);
    for (const [entry, id] of applied) {
      for (const blocker of entry.blockedBy) {
        if (exists(blocker)) wantBlocks.add(`${blocker} ${id}`);
        else result.warnings.push(`line ${entry.line}: blocker ${blocker} is not on this machine; link skipped`);
      }
      for (const other of entry.relates) {
        if (exists(other)) wantRelates.add(pair(id, other));
        else result.warnings.push(`line ${entry.line}: related item ${other} is not on this machine; link skipped`);
      }
    }

    const ids = [...appliedIds];
    const placeholders = ids.map(() => "?").join(", ");
    const currentLinks =
      ids.length === 0
        ? []
        : (db
            .prepare(`SELECT from_id, to_id, kind FROM item_links WHERE from_id IN (${placeholders}) OR to_id IN (${placeholders})`)
            .all(...ids, ...ids) as { from_id: string; to_id: string; kind: "blocks" | "relates" }[]);
    for (const link of currentLinks) {
      if (conflicted.has(link.from_id) || conflicted.has(link.to_id)) continue;
      const wanted =
        link.kind === "blocks" ? !appliedIds.has(link.to_id) || wantBlocks.has(`${link.from_id} ${link.to_id}`) : wantRelates.has(pair(link.from_id, link.to_id));
      if (wanted) continue;
      links.remove({ fromId: link.from_id, toId: link.to_id, kind: link.kind });
      result.linksRemoved++;
    }
    const has = db.prepare("SELECT 1 FROM item_links WHERE from_id = ? AND to_id = ? AND kind = ?");
    for (const key of wantBlocks) {
      const [fromId, toId] = key.split(" ") as [string, string];
      if (conflicted.has(fromId)) continue;
      if (has.get(fromId, toId, "blocks")) continue;
      links.add({ fromId, toId, kind: "blocks" }); // a cycle fails the whole import with link_cycle
      result.linksAdded++;
    }
    for (const key of wantRelates) {
      const [a, b] = key.split(" ") as [string, string];
      if (conflicted.has(a) || conflicted.has(b)) continue;
      if (has.get(a, b, "relates")) continue;
      links.add({ fromId: a, toId: b, kind: "relates" });
      result.linksAdded++;
    }
  }

  /** Puts each column in file order: items from its own section, then items ticked or unticked into it. */
  function reorder(placed: { entry: BoardFileItem; section: string; target: Status }[], applied: Map<BoardFileItem, string>, result: ImportResult): void {
    const byColumn = new Map<string, string[]>();
    for (const own of [true, false]) {
      for (const { entry, section, target } of placed) {
        const id = applied.get(entry);
        if (!id || (section === target.key) !== own) continue;
        byColumn.set(target.key, [...(byColumn.get(target.key) ?? []), id]);
      }
    }
    for (const [status, wanted] of byColumn) {
      const index = new Map(wanted.map((id, i) => [id, i]));
      const projectId = (db.prepare("SELECT project_id FROM items WHERE id = ?").get(wanted[0]!) as { project_id: string }).project_id;
      const sequence = (db.prepare("SELECT id FROM items WHERE project_id = ? AND status = ? ORDER BY sort_key").all(projectId, status) as { id: string }[])
        .map((r) => index.get(r.id))
        .filter((i): i is number => i !== undefined);
      const keep = keepInPlace(sequence);
      wanted.forEach((id, i) => {
        if (keep.has(i)) return;
        items.move({ id, placement: i === 0 ? { position: "top" } : { after: wanted[i - 1]! } });
        result.reordered++;
      });
    }
  }

  /** Loads a board file into a project (SPEC section 3, "Board files"). Runs in one transaction. */
  function project(projectId: string, text: string, options: ImportOptions = {}): ImportResult {
    parse(idSchema, projectId);
    projectRow(store, projectId);
    const doc = parseBoard(text);
    if (!options.dryRun) return store.tx(() => run(projectId, doc, options));
    let result: ImportResult | undefined;
    try {
      store.tx(() => {
        result = run(projectId, doc, options);
        throw ROLLBACK;
      });
    } catch (err) {
      if (err !== ROLLBACK) throw err;
    }
    return result!;
  }

  return { project };
}

export type ImportService = ReturnType<typeof createImportService>;
