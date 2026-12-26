import { invalid, SlateError } from "../errors.js";
import { idSchema } from "../schemas.js";
import type { ItemDetail, ProjectDetail, Status } from "../types.js";
import { type BoardFileColumn, type BoardFileDocument, type BoardFileItem, type BoardFileRef, headerLines, parseBoard } from "./board-format.js";
import { isArtifactId } from "../keys.js";
import { type Ctx, parse } from "./context.js";
import type { ItemService } from "./items.js";
import type { LinkService } from "./links.js";
import type { ProjectService } from "./projects.js";
import type { RefService } from "./refs.js";
import { listing, listings, restoredItem, type RoadmapFileService } from "./roadmap-file.js";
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

interface LinkRow {
  from_id: string;
  to_id: string;
  kind: "blocks" | "relates";
  created_at: string;
}

type LinkEnds = Omit<LinkRow, "created_at">;

const ROLLBACK = Symbol("dry run");

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function sameColumns(a: Status[], b: BoardFileColumn[]): boolean {
  return (
    a.length === b.length &&
    a.every((s, i) => s.key === b[i]!.key && s.label === b[i]!.label && s.kind === b[i]!.kind && s.isDefault === b[i]!.isDefault)
  );
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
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
  roadmapFile: RoadmapFileService,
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
   * already (`held`) is skipped, as is a file in a project without a repository.
   */
  function usableRefs(entry: BoardFileItem, project: { key: string | null; name: string; noRepository: boolean }, held: { type: string; target: string }[]): { wanted: BoardFileRef[]; warnings: string[]; skipped: boolean } {
    const wanted: BoardFileRef[] = [];
    const warnings: string[] = [];
    let skipped = false;
    for (const ref of entry.refs) {
      if (ref.type === "file" && project.noRepository) {
        warnings.push(`line ${ref.line}: ${project.name} has no repository, so no file ${ref.target}; ref skipped`);
        skipped = true;
        continue;
      }
      if (ref.type !== "artifact") {
        wanted.push(ref);
        continue;
      }
      const found = refs.findArtifact(ref.target, project);
      const target = found ?? ref.target;
      const same = wanted.find((w) => w.type === "artifact" && w.target === target);
      if (same) {
        if (ref.label && ref.label !== same.label) skipped = true;
        continue;
      }
      if (!found) {
        const kept = isArtifactId(target) || held.some((h) => h.type === "artifact" && h.target === target);
        const name = `artifact ${ref.target}${ref.label ? ` (${ref.label})` : ""}`;
        warnings.push(`line ${ref.line}: ${name} is not on this machine; ref ${kept ? "kept without its artifact" : "skipped"}`);
        if (!kept) {
          skipped = true;
          continue;
        }
      }
      wanted.push({ ...ref, target });
    }
    return { wanted, warnings, skipped };
  }

  /** Replaces an item's refs with `wanted`, in order, when they differ. Returns whether anything changed. */
  function syncRefs(item: ItemDetail, wanted: BoardFileRef[]): boolean {
    if (sameRefs(item.refs, wanted)) return false;
    for (const ref of item.refs) refs.remove(ref.id);
    const base = Date.parse(ctx.now());
    wanted.forEach((ref, i) => refs.add({ itemId: item.id, type: ref.type, target: ref.target, label: ref.label }, { createdAt: new Date(base + i).toISOString() }));
    return true;
  }

  /**
   * Applies the file. `untaken`: what it says that the board did not take in, so that writing it from the board would undo
   * it; `pruneNote`: when that is an item taken out, what prune would do. `onDisk`: it is the roadmap file, edited;
   * `held`: it is that file, edited or not.
   */
  function run(projectId: string, doc: BoardFileDocument, options: ImportOptions, onDisk: boolean, held: boolean): { result: ImportResult; untaken: string[]; pruneNote: string } {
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

    const listed = roadmapFile.listed(projectId);
    const judged = judgeLinks(projectId, doc, listed, held);

    // Create, update and move. `applied` maps file items to the board item ids they now are.
    const applied = new Map<BoardFileItem, string>();
    const conflicted = new Set<string>();
    const revisions = new Map<string, number>();
    const untaken: string[] = [];
    for (const { entry, target } of placed) {
      const fields = {
        title: entry.title,
        details: entry.details,
        milestone: entry.milestone,
        priority: entry.priority,
        tags: entry.tags,
      };
      const existing = entry.id ? (db.prepare("SELECT 1 FROM items WHERE id = ?").get(entry.id) ? items.get(entry.id) : null) : null;
      const { wanted, warnings, skipped } = usableRefs(entry, project, existing?.refs ?? []);

      if (skipped) untaken.push(`a ref was skipped on '${entry.title}'`);

      if (!existing) {
        const completedAt = entry.completedOn ? `${entry.completedOn}T00:00:00.000Z` : undefined;
        const created = entry.id
          ? items.restore(projectId, { ...fields, status: target.key }, { id: entry.id, revision: entry.revision ?? 1, ...(completedAt ? { completedAt } : {}) })
          : items.restore(projectId, { ...fields, status: target.key }, completedAt ? { completedAt } : {});
        syncRefs(created, wanted);
        result.warnings.push(...warnings);
        applied.set(entry, created.id);
        revisions.set(created.id, created.revision);
        if (target.kind !== "done" && entry.completedOn !== null) untaken.push(`'${entry.title}' has a done date and is not done`);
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
      const linksChanged = judged.changes(entry, existing.id);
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
        const { warning } = items.move({ id: existing.id, status: target.key });
        if (warning) result.warnings.push(`'${entry.title}' is done, but ${warning}`);
        result.moved.push({ id: existing.id, title: entry.title, from: existing.status, to: target.key });
      }
      // The date is the board's: one typed over it, or taken out, is not applied. A box just ticked has none yet.
      if (target.kind === "done" && (entry.completedOn !== null || !statusChanged) && entry.completedOn !== (items.get(existing.id).completedAt?.slice(0, 10) ?? null)) {
        untaken.push(`the done date of '${entry.title}' is not changed`);
      }
      // Unticked, an item leaves its date behind; any other date on one that is not done was typed.
      if (target.kind !== "done" && entry.completedOn !== null && entry.completedOn !== existing.completedAt?.slice(0, 10)) {
        untaken.push(`'${entry.title}' has a done date and is not done`);
      }
      // As the file has it, the item is what it was there at that revision. One only put in another place keeps its own.
      if (entry.revision !== null && entry.revision > existing.revision) revisions.set(existing.id, entry.revision);
      else if (changed.length === 0 && !statusChanged) revisions.set(existing.id, existing.revision);
    }

    const inFile = new Set([...applied.values(), ...conflicted]);
    const synced = syncLinks(projectId, applied, conflicted, result, judged, !onDisk);
    untaken.push(...synced.untaken);
    reorder(placed, applied, result);
    for (const [id, revision] of revisions) items.setRevision(id, revision);

    if (options.prune) {
      const rows = db.prepare("SELECT id, title FROM items WHERE project_id = ? ORDER BY sort_key").all(projectId) as { id: string; title: string }[];
      for (const row of rows) {
        if (inFile.has(row.id)) continue;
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
    // After prune, which takes the links of what it deletes.
    const since = named(projectId, synced.since);
    if (since.length > 0) {
      result.warnings.push(`kept on the board, as the roadmap file did not list ${since.length === 1 ? "it" : "them"} when slate last wrote it: ${since.join(", ")}. If you took one out of a later export by hand, unlink it on the board`);
    }
    const unlinked = named(projectId, synced.unlinked);
    if (unlinked.length > 0) result.warnings.push(`not linked again, as removed on the board since slate last wrote the roadmap file: ${unlinked.join(", ")}`);
    const unsure = named(projectId, synced.unsure);
    if (unsure.length > 0) {
      const says = `the board has links ${onDisk ? "it" : "the file"} lacks, and slate cannot tell whether they were taken out of the file or made on the board since: ${unsure.join(", ")} (they stay on the board; unlink them there, or list them in the file)`;
      if (onDisk) untaken.push(says);
      else result.warnings.push(says);
    }
    if (listed !== undefined) {
      // One may have been removed on the board since that text was exported. Those of an item the import made come with it.
      const made = new Set(result.created.map((c) => c.id));
      const added = named(projectId, synced.added.filter((l) => !made.has(l.from_id) && !made.has(l.to_id) && (!onDisk || judged.maybeRemoved(l))));
      if (added.length > 0) result.warnings.push(`${options.dryRun ? "would be linked" : "linked"} on the board, as the file lists ${added.length === 1 ? "it" : "them"}: ${added.join(", ")}`);
    }
    if (synced.removed.length > 0) result.warnings.push(`${options.dryRun ? "would be removed" : "removed"} from the board, as the file does not list ${synced.removed.length === 1 ? "it" : "them"}: ${synced.removed.join(", ")}`);
    const either = (rows: LinkEnds[]) => rows.flatMap((l) => [listing(l.kind, l.to_id, l.from_id), listing(l.kind, l.from_id, l.to_id)]);
    // Not for another text, a backup of the file included: that says nothing of what the file on disk lists.
    if (held) roadmapFile.relist(projectId, listings(doc, (entry) => applied.get(entry) ?? entry.id), judged.later, either(synced.added), either(synced.unlinked), result.created.map((c) => c.id));
    const rest = missing(project, doc, inFile, result, judged.newerItem);
    return { result, untaken: [...untaken, ...rest.untaken], pruneNote: rest.pruneNote };
  }

  /**
   * What an import does with the links of the board, told before it changes anything: from what the file lists, and from
   * what the roadmap file listed before it was edited (`listed`, see `RoadmapFileService.listed`). `isFile`: what is
   * imported is that file, as it is on disk. Any other text, a backup of it included, adds back all the links it lists.
   */
  function judgeLinks(projectId: string, doc: BoardFileDocument, listed: Map<string, string> | null | undefined, isFile: boolean) {
    const now = new Set(listings(doc));
    const ids = new Set(doc.sections.flatMap((s) => s.items.flatMap((e) => (e.id ? [e.id] : []))));
    const onBoard = (id: string) => db.prepare("SELECT 1 FROM items WHERE id = ?").get(id) !== undefined;
    const restored = new Set([...ids].filter((id) => !onBoard(id)));
    const rows = db
      .prepare(
        `SELECT from_id, to_id, kind, created_at FROM item_links
           WHERE from_id IN (SELECT id FROM items WHERE project_id = ?1) OR to_id IN (SELECT id FROM items WHERE project_id = ?1) ORDER BY created_at, from_id, to_id`,
      )
      .all(projectId) as unknown as LinkRow[];
    // The ways a file lists it: a blocker under the blocked item only.
    const ways = (l: LinkEnds) => [listing(l.kind, l.to_id, l.from_id), ...(l.kind === "relates" ? [listing(l.kind, l.from_id, l.to_id)] : [])];
    const board = new Set(rows.flatMap(ways));
    const held = (l: LinkEnds) => ways(l).flatMap((way) => listed?.get(way) ?? []);
    const inFile = (l: LinkRow) => ways(l).some((way) => now.has(way));

    // A file that lists what is newer than slate last wrote is a later export, which slate was not told of.
    const last = projectRow(store, projectId).roadmap_number;
    const newer = last === null ? [] : (db.prepare("SELECT id FROM items WHERE project_id = ? AND number >= ?").all(projectId, last) as { id: string }[]);
    const newerItem = newer.some((r) => ids.has(r.id) && !listed?.has(restoredItem(r.id)));
    const later = newerItem || (!!listed && rows.some((l) => inFile(l) && held(l).length === 0));

    /** `since`: the roadmap file never listed it. `unsure`: it may have been taken out by hand, or made on the board since. */
    function fate(l: LinkRow): "keep" | "since" | "unsure" | "remove" {
      if (inFile(l) || !(ids.has(l.to_id) || (l.kind === "relates" && ids.has(l.from_id)))) return "keep";
      if (listed === undefined) return "remove";
      const at = held(l);
      if (listed && at.length === 0 && !later) return "since";
      // One made again since has another time than the one the file listed.
      return at.includes(l.created_at) ? "remove" : "unsure";
    }

    /** The board has removed a link the roadmap file listed when slate wrote it. Not one that went with an item the file brings back. */
    const unlinked = (l: LinkEnds) =>
      !ways(l).some((way) => board.has(way)) && held(l).some((at) => at !== "") && !restored.has(l.from_id) && !restored.has(l.to_id);

    /** Such a link is not added back by the file, unless that is a later export, where it may have been typed. */
    const heldBack = (l: LinkEnds) => isFile && !later && unlinked(l);

    /**
     * A link the edited file adds may be one the board had removed, and not one typed in: what the file listed is not
     * known, or it is a later export. If an earlier import left such a link for a conflict, it is on record as "" since;
     * so is one that went with an item an import brought back, but nobody removed that.
     */
    const maybeRemoved = (l: LinkEnds) =>
      listed === null || later || (held(l).includes("") && !listed?.has(restoredItem(l.from_id)) && !listed?.has(restoredItem(l.to_id)));

    /** Whether the import adds or removes a link of the item. */
    function changes(entry: BoardFileItem, id: string): boolean {
      if (rows.some((l) => (l.to_id === id || (l.kind === "relates" && l.from_id === id)) && fate(l) === "remove")) return true;
      const adds = (l: LinkEnds) => !board.has(ways(l)[0]!) && !heldBack(l) && (restored.has(l.from_id) || onBoard(l.from_id));
      return entry.blockedBy.some((other) => adds({ kind: "blocks", from_id: other, to_id: id })) || entry.relates.some((other) => adds({ kind: "relates", from_id: other, to_id: id }));
    }

    return { rows, later, newerItem, fate, held: (way: string) => listed?.has(way) === true, unlinked, heldBack, maybeRemoved, changes };
  }

  /** Links by the titles of their items, for a person to read; without those of an item that is gone. */
  function named(projectId: string, rows: LinkEnds[]): string[] {
    // A relation is stored either way round: the older item first, or this project's.
    const ends = db.prepare(
      `SELECT f.title AS a, t.title AS b, CASE WHEN f.project_id = t.project_id THEN f.number > t.number ELSE f.project_id <> ? END AS turned
         FROM items f JOIN items t ON t.id = ? WHERE f.id = ?`,
    );
    return rows.flatMap((l) => {
      const found = ends.get(projectId, l.to_id, l.from_id) as { a: string; b: string; turned: number } | undefined;
      if (!found) return [];
      if (l.kind === "blocks") return [`'${found.a}' blocks '${found.b}'`];
      return [found.turned ? `'${found.b}' relates to '${found.a}'` : `'${found.a}' relates to '${found.b}'`];
    });
  }

  /** The rest of what the board did not take in: conflicts, text it has no place for, and what the file lacks and it keeps. */
  function missing(before: ProjectDetail, doc: BoardFileDocument, inFile: Set<string>, result: ImportResult, listsNewer: boolean): { untaken: string[]; pruneNote: string } {
    const out: string[] = [];
    if (result.conflicts.length > 0) out.push(count(result.conflicts.length, "conflict"));
    // The header repeats the frontmatter for readers; after an edit there, it still says what the board did.
    const beyond = (description: string | null | undefined) => {
      const known = headerLines(doc.project ?? before.name, description);
      return doc.header.filter(({ text }) => {
        const at = known.indexOf(text.trimEnd());
        if (at >= 0) known.splice(at, 1);
        return at < 0;
      });
    };
    const [asRead, asWritten] = [beyond(doc.description), beyond(before.description)];
    const prose = [...(asRead.length < asWritten.length ? asRead : asWritten), ...doc.ignored];
    const lost = [...new Set(prose.map((l) => l.line))].sort((a, b) => a - b);
    if (lost.length > 0) out.push(`the board has no place for the text on line${lost.length === 1 ? "" : "s"} ${lost.join(", ")}`);
    if (doc.project !== null && doc.project !== before.name) out.push("it names another project");
    const order = doc.sections.map((s) => doc.columns.findIndex((c) => c.key === s.column.key));
    if (order.some((at, n) => n > 0 && at < order[n - 1]!)) out.push("its columns are not in the order its frontmatter gives");

    // Items newer than the file were never in it. The others were taken out by hand, which only prune takes in. Of a file
    // that lists a newer one, what it lacks may all be taken out.
    const rows = db.prepare("SELECT id, number, milestone FROM items WHERE project_id = ?").all(before.id) as { id: string; number: number | null; milestone: string | null }[];
    const written = listsNewer ? null : projectRow(store, before.id).roadmap_number;
    const kept = rows.filter((r) => !inFile.has(r.id));
    const newer = kept.filter((r) => written !== null && r.number !== null && r.number >= written);
    const gone = kept.length - newer.length;
    if (gone > 0) out.push(`${count(gone, "item")} on the board ${gone === 1 ? "is" : "are"} not in it`);
    const after = projects.get(before.id);
    const known = new Set([...doc.milestones, ...newer.map((r) => r.milestone), ...doc.sections.flatMap((s) => s.items.map((e) => e.milestone))]);
    const lacks = [
      ...after.milestones.filter((m) => !known.has(m)).map((m) => `the milestone '${m}'`),
      ...after.statuses.filter((s) => !doc.columns.some((c) => c.key === s.key)).map((s) => `the column '${s.label}'`),
      ...(doc.description === undefined && after.description ? ["the project's description"] : []),
    ];
    if (lacks.length > 0) out.push(`it lacks ${lacks.join(", ")}`);
    const since = written === null ? "also any made since slate wrote it" : `${newer.length} of them made since slate wrote it`;
    const pruneNote = gone > 0 ? `. An import with prune deletes from the board every item the file lacks: ${kept.length}, ${since}` : "";
    return { untaken: out, pruneNote };
  }

  /**
   * Links follow the file for the items it applied. A blocks link belongs to the blocked item's
   * 'blocked by' list; a relates link exists when either end lists it. Links that touch a conflicted
   * item are left alone, and so are those the file cannot know (see `judgeLinks`).
   *
   * Returns what the file says of links that the board did not take in (`untaken`), the links kept as made `since`, those
   * kept because it is `unsure` who took them out, those not added as `unlinked` on the board, those `added`, and, when
   * `nameRemoved`, the names of those `removed`: for a text that is not the edited roadmap file, where one made since it
   * was exported cannot be told.
   */
  function syncLinks(
    projectId: string,
    applied: Map<BoardFileItem, string>,
    conflicted: Set<string>,
    result: ImportResult,
    judged: ReturnType<typeof judgeLinks>,
    nameRemoved: boolean,
  ): { untaken: string[]; since: LinkRow[]; unsure: LinkRow[]; unlinked: LinkEnds[]; added: LinkEnds[]; removed: string[] } {
    const untaken: string[] = [];
    const since: LinkRow[] = [];
    const unsure: LinkRow[] = [];
    const unlinked: LinkEnds[] = [];
    const added: LinkEnds[] = [];
    const removed: string[] = [];
    const byId = new Map([...applied].map(([entry, id]) => [id, entry]));
    const exists = (id: string) => db.prepare("SELECT 1 FROM items WHERE id = ?").get(id) !== undefined;
    const wantBlocks = new Set<string>();
    const wantRelates = new Set<string>();
    const pair = (a: string, b: string) => (a < b ? `${a} ${b}` : `${b} ${a}`);
    for (const [entry, id] of applied) {
      for (const blocker of entry.blockedBy) {
        if (exists(blocker)) wantBlocks.add(`${blocker} ${id}`);
        else {
          untaken.push(`a link was skipped on '${entry.title}'`);
          result.warnings.push(`line ${entry.line}: blocker ${blocker} is not on this machine; link skipped`);
        }
      }
      for (const other of entry.relates) {
        if (exists(other)) wantRelates.add(pair(id, other));
        else {
          untaken.push(`a link was skipped on '${entry.title}'`);
          result.warnings.push(`line ${entry.line}: related item ${other} is not on this machine; link skipped`);
        }
      }
    }

    for (const link of judged.rows) {
      if (conflicted.has(link.from_id) || conflicted.has(link.to_id)) continue;
      const fate = judged.fate(link);
      if (fate === "keep") {
        // Taken out at one end while the other still lists it: the board keeps it. One the file is known to have listed
        // at that end only was added there, and an import before this one took it in.
        const [from, to] = [byId.get(link.from_id), byId.get(link.to_id)];
        if (link.kind !== "relates" || !from || !to) continue;
        const ends = [listing("relates", link.from_id, link.to_id), listing("relates", link.to_id, link.from_id)] as const;
        const [there, gone] = from.relates.includes(link.to_id) ? ends : [ends[1], ends[0]];
        const both = from.relates.includes(link.to_id) && to.relates.includes(link.from_id);
        if (!both && !(judged.held(there) && !judged.held(gone))) {
          untaken.push(`the relation of '${from.title}' and '${to.title}' is listed at one end only (take it out of both, or list it at both)`);
        }
        continue;
      }
      if (fate !== "remove") {
        (fate === "since" ? since : unsure).push(link);
        continue;
      }
      if (nameRemoved) removed.push(...named(projectId, [link]));
      links.remove({ fromId: link.from_id, toId: link.to_id, kind: link.kind });
      result.linksRemoved++;
    }
    const has = db.prepare("SELECT 1 FROM item_links WHERE from_id = ? AND to_id = ? AND kind = ?");
    const add = (kind: LinkRow["kind"], fromId: string, toId: string) => {
      if (conflicted.has(fromId) || conflicted.has(toId) || has.get(fromId, toId, kind)) return;
      const link = { kind, from_id: fromId, to_id: toId };
      if (judged.heldBack(link)) {
        unlinked.push(link);
        return;
      }
      try {
        links.add({ fromId, toId, kind }); // a cycle fails the whole import with link_cycle
      } catch (err) {
        // But for one the board removed, to reverse it: that stays as the board has it.
        if (!judged.unlinked(link) || !(err instanceof SlateError) || err.code !== "link_cycle") throw err;
        unlinked.push(link);
        return;
      }
      added.push(link);
      result.linksAdded++;
    };
    for (const key of wantBlocks) add("blocks", ...(key.split(" ") as [string, string]));
    for (const key of wantRelates) add("relates", ...(key.split(" ") as [string, string]));
    return { untaken, since, unsure, unlinked, added, removed };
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
    // What becomes of the roadmap file never fails an import.
    const quietly = <T>(read: () => T, otherwise: T): T => {
      try {
        return read();
      } catch {
        return otherwise;
      }
    };
    const apply = () => {
      const edited = quietly(() => roadmapFile.holdsEdit(projectId, text), false);
      const { result, untaken, pruneNote } = run(projectId, doc, options, edited, quietly(() => roadmapFile.holds(projectId, text), false));
      if (edited && untaken.length > 0) {
        // Its lines without an id made items, which a second import would make again.
        const twice = !options.dryRun && doc.sections.some((s) => s.items.some((e) => e.id === null));
        result.warnings.push(
          `the roadmap file stays as it is on disk, and does not follow the board: ${[...new Set(untaken)].join("; ")}. To have slate write it afresh from the board at the next change, delete the file${twice ? "" : "; or correct it and import it again"}${pruneNote}`,
        );
      } else if (!edited && quietly(() => roadmapFile.status(projectId).state, "off") === "edited") {
        result.warnings.push("what was imported is not the roadmap file as it is on disk, which was edited and stays as it is: import that file itself, or delete it to have slate write it afresh at the next change");
      }
      return { result, settles: edited && untaken.length === 0 };
    };
    if (!options.dryRun) {
      const { result, settles } = store.tx(apply);
      if (settles) roadmapFile.settle(projectId, text);
      return result;
    }
    let result: ImportResult | undefined;
    try {
      store.tx(() => {
        result = apply().result;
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
