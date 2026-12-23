/**
 * Artifacts: documents made in a project, by agents over MCP and by the user in the UI, optionally attached to an item.
 * The `artifacts` row holds the current kind, title and content; every change of any is also kept as a revision (who,
 * when, an optional note), so a change can be seen and undone. Only the last MAX_ARTIFACT_REVISIONS are kept.
 *
 * A write is the whole new content or a list of exact replacements (`edits`), which keeps an agent's update of a long
 * document small; a sheet also takes `ops` on its cells, rows and columns. `expectedRevision` makes a write fail with `conflict` when someone else wrote in between;
 * `madeTo` has a sheet's `ops`, numbered on an earlier revision, made where their rows and columns are now (sheet-moves.ts).
 */
import { SlateError, invalid, notFound } from "../errors.js";
import { artifactKey, itemKey, resolveArtifactId, resolveItemId, takeArtifactNumber } from "../keys.js";
import {
  type ArtifactCreateInput,
  type ArtifactListInput,
  type ArtifactRestoreInput,
  type ArtifactMoveInput,
  type ArtifactUpdateInput,
  MAX_ARTIFACT_BYTES,
  artifactCreateSchema,
  artifactListSchema,
  artifactRestoreSchema,
  artifactMoveSchema,
  artifactUpdateSchema,
  idSchema,
} from "../schemas.js";
import type { Artifact, ArtifactAuthor, ArtifactKind, ArtifactRevision, ArtifactSummary } from "../types.js";
import { parseCanvas, serializeCanvas } from "../canvas.js";
import { type DesignOp, applyDesignOps, describeDesignOps, parseDesign, serializeDesign } from "../design.js";
import { MAX_SITE_BYTES, MAX_SITE_REVISIONS, SITE_OPS, type SiteOp, applySiteOps, describeSiteOps, parseSite, serializeSite } from "../site.js";
import type { Sheet, SheetOp } from "../sheet.js";
import { parseSheet, serializeSheet } from "../sheet.js";
import { type Over, type SheetMoves, type SheetView, applyWithMoves, movesBetween, renumber } from "../sheet-moves.js";
import { type Ctx, parse } from "./context.js";
import { itemRow, projectRow } from "./rows.js";

/**
 * A shape the user selected in a focused SVG frame: its place (indices of element children from the root `<svg>`,
 * `/1/1`), what the layers list calls it, its element name, and its markup as it is now.
 */
export interface FocusSelection {
  path: string;
  name: string;
  kind: string;
  markup: string;
}

/** Revisions kept per artifact; older ones are dropped as new ones are written. */
export const MAX_ARTIFACT_REVISIONS = 50;
/** Writes of a sheet back to which an edit's row is followed; an agent may fill one in cell by cell while a user types. */
const MAX_SHEET_CHANGES = 500;
/** The longest the server takes over a PDF, its turn at the browser included: a client waits as long. */
export const PDF_LIMIT_MS = 240_000;
/** A sheet filled in cell by cell would be a revision per cell: one author's `ops` this close together are kept as one. */
export const ARTIFACT_BURST_MS = 2 * 60 * 1000;

interface Row {
  id: string;
  project_id: string;
  item_id: string | null;
  kind: string;
  title: string;
  content: string;
  revision: number;
  created_at: string;
  updated_at: string;
  size: number;
  author: string | null;
  item_title: string | null;
  item_number: number | null;
  project_key: string | null;
  number: number | null;
}

/** `content` is left out of lists: `columns` is `a.content` or a placeholder. */
const select = (content: boolean) =>
  `SELECT a.id, a.project_id, a.item_id, a.kind, a.title, ${content ? "a.content" : "'' AS content"}, a.revision, a.created_at, a.updated_at,
     LENGTH(CAST(a.content AS BLOB)) AS size, r.author, i.title AS item_title, i.number AS item_number, p.key AS project_key, a.number
   FROM artifacts a
   JOIN projects p ON p.id = a.project_id
   LEFT JOIN artifact_revisions r ON r.artifact_id = a.id AND r.revision = a.revision
   LEFT JOIN items i ON i.id = a.item_id`;

function summary(row: Row): ArtifactSummary {
  return {
    id: row.id,
    key: artifactKey(row.project_key, row.number),
    projectId: row.project_id,
    item: row.item_id && row.item_title !== null ? { id: row.item_id, key: itemKey(row.project_key, row.item_number), title: row.item_title } : null,
    kind: row.kind as ArtifactKind,
    title: row.title,
    revision: row.revision,
    author: (row.author ?? "agent") as ArtifactAuthor,
    size: row.size,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** A kind in the words of the note a change of kind leaves in the history, which the user reads. */
const KIND_NAMES: Record<string, string> = { markdown: "a document", sheet: "a sheet", html: "a web page", canvas: "a canvas", design: "a design", site: "a site" };

const bytes = (text: string) => Buffer.byteLength(text, "utf8");

export function createArtifactService(ctx: Ctx) {
  const { store } = ctx;
  const db = store.db;

  /** The artifact a reference names: its id, or its key (`SLT-A3`). */
  function row(ref: string): Row {
    const found = db.prepare(`${select(true)} WHERE a.id = ?`).get(resolveArtifactId(store, parse(idSchema, ref))) as unknown as Row | undefined;
    if (!found) throw notFound("artifact", ref);
    return found;
  }

  function sized(content: string, max = MAX_ARTIFACT_BYTES): string {
    const size = bytes(content);
    if (size > max) throw new SlateError("too_large", `${max === MAX_ARTIFACT_BYTES ? "an artifact's" : "a site's"} content is at most ${max} bytes; this is ${size}`, { size, max });
    return content;
  }

  /** The content as it is stored for its kind: a sheet or a canvas is checked and written in its canonical form. */
  function stored(kind: string, content: string): string {
    if (kind === "sheet") return sized(serializeSheet(parseSheet(content)));
    if (kind === "canvas") return sized(serializeCanvas(parseCanvas(content)));
    if (kind === "design") return sized(serializeDesign(parseDesign(content)));
    if (kind === "site") return sized(serializeSite(parseSite(content)), MAX_SITE_BYTES);
    return sized(content);
  }

  /** The item an artifact is attached to must be in the artifact's project. */
  function itemIn(projectId: string, ref: string): string {
    const item = itemRow(store, resolveItemId(store, ref, projectId));
    if (item.project_id !== projectId) throw invalid(`item ${ref} is in another project; an artifact attaches to an item of its own project`);
    return item.id;
  }

  /**
   * Records a revision. With `burst` (a write by `ops`, or one that says it is a step of a run), the revision before it is dropped when the same author wrote
   * it, without a note, less than ARTIFACT_BURST_MS ago: the two read as one change. The first revision always stays.
   */
  function keep(id: string, revision: number, kind: string, title: string, content: string, author: ArtifactAuthor, note: string | undefined, at: string, burst = false, merge = false): void {
    const since = new Date(Date.parse(at) - ARTIFACT_BURST_MS).toISOString();
    if (burst && note === undefined && revision > 2) {
      db.prepare("DELETE FROM artifact_revisions WHERE artifact_id = ? AND revision = ? AND author = ? AND note IS NULL AND created_at >= ?").run(id, revision - 1, author, since);
    }
    // A run of view changes (hiding, showing) by one author reads as one revision.
    if (merge && note !== undefined && revision > 2) {
      db.prepare("DELETE FROM artifact_revisions WHERE artifact_id = ? AND revision = ? AND author = ? AND note = ? AND created_at >= ?").run(id, revision - 1, author, note, since);
    }
    db.prepare("INSERT INTO artifact_revisions (artifact_id, revision, kind, title, content, author, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
      id,
      revision,
      kind,
      title,
      content,
      author,
      note ?? null,
      at,
    );
    // By how many there are, not by their numbers: the steps of a run take numbers and leave no revision.
    db.prepare("DELETE FROM artifact_revisions WHERE artifact_id = ?1 AND revision NOT IN (SELECT revision FROM artifact_revisions WHERE artifact_id = ?1 ORDER BY revision DESC LIMIT ?2)").run(id, MAX_ARTIFACT_REVISIONS);
    // Sites are large, so fewer of them are kept; what the artifact was before it became one stays.
    if (kind === "site") {
      db.prepare(
        `DELETE FROM artifact_revisions WHERE artifact_id = ?1 AND kind = 'site' AND revision NOT IN
           (SELECT revision FROM artifact_revisions WHERE artifact_id = ?1 AND kind = 'site' ORDER BY revision DESC LIMIT ?2)`,
      ).run(id, MAX_SITE_REVISIONS);
    }
  }

  /** `content` with each edit applied in order; an `old` that is missing, or there more than once, fails and names itself. */
  function applyEdits(content: string, edits: { old: string; new: string }[]): string {
    let out = content;
    edits.forEach((edit, index) => {
      const at = out.indexOf(edit.old);
      const short = edit.old.length > 80 ? `${edit.old.slice(0, 80)}…` : edit.old;
      if (at === -1) throw invalid(`edit ${index + 1}: the text to replace is not in the artifact: ${JSON.stringify(short)}`, { edit: index });
      if (out.indexOf(edit.old, at + 1) !== -1) throw invalid(`edit ${index + 1}: the text to replace occurs more than once; include more of its surroundings: ${JSON.stringify(short)}`, { edit: index });
      out = out.slice(0, at) + edit.new + out.slice(at + edit.old.length);
    });
    return out;
  }

  function create(input: ArtifactCreateInput): Artifact {
    const parsed = parse(artifactCreateSchema, input);
    return store.tx(() => {
      const project = projectRow(store, parsed.projectId);
      const itemId = parsed.itemId === undefined ? null : itemIn(project.id, parsed.itemId);
      const id = ctx.newId();
      const now = ctx.now();
      const content = stored(parsed.kind ?? "markdown", parsed.content);
      db.prepare("INSERT INTO artifacts (id, number, project_id, item_id, kind, title, content, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)").run(
        id,
        takeArtifactNumber(store, project.id),
        project.id,
        itemId,
        parsed.kind ?? "markdown",
        parsed.title,
        content,
        now,
        now,
      );
      keep(id, 1, parsed.kind ?? "markdown", parsed.title, content, parsed.author ?? "agent", parsed.note, now);
      ctx.emit("artifact.created", { workspaceId: project.workspace_id, projectId: project.id, id, revision: 1 });
      return get(id);
    });
  }

  /**
   * Change the title, the content (whole, or by `edits`), the kind (with content written for it) or the item it is
   * attached to. A new title, content or kind makes a new revision; a write that changes none of them makes none (but for a
   * sheet whose rows were taken out and put back alike: they are others).
   */
  function update(input: ArtifactUpdateInput): Artifact {
    const parsed = parse(artifactUpdateSchema, input);
    return store.tx(() => {
      const current = row(parsed.id);
      if (parsed.expectedRevision !== undefined && parsed.expectedRevision !== current.revision) {
        throw new SlateError("conflict", `artifact ${current.id} is at revision ${current.revision}, not ${parsed.expectedRevision}; read it again and retry`, {
          artifact: { ...summary(current), content: current.content },
        });
      }
      if (parsed.expectedKind !== undefined && parsed.expectedKind !== current.kind) {
        throw new SlateError("conflict", `artifact ${current.id} is ${current.kind}, not ${parsed.expectedKind}; read it again and retry`, {
          artifact: { ...summary(current), content: current.content },
        });
      }
      const project = projectRow(store, current.project_id);
      const title = parsed.title ?? current.title;
      const kind = parsed.kind ?? current.kind;
      const rekinded = kind !== current.kind;
      if (rekinded && parsed.content === undefined) {
        throw invalid(`this artifact is ${current.kind}; to make it ${kind}, pass its whole new content, written as ${kind}`, { kind: current.kind });
      }
      if (parsed.ops && !["sheet", "design", "site"].includes(current.kind)) throw invalid(`ops change a sheet, a design or a site; this artifact is ${current.kind}. Use content or edits`);
      const DESIGN_OPS = new Set(["add_frame", "update_frame", "duplicate_frame", "remove_frame", "choose_frame", "restore_iteration", "set_section", "describe_board"]);
      const kindOfOp = (op: string) => (DESIGN_OPS.has(op) ? "design" : SITE_OPS.has(op) ? "site" : "sheet");
      const misplaced = parsed.ops?.find((op) => kindOfOp(op.op) !== current.kind);
      if (misplaced) throw invalid(`the op '${misplaced.op}' does not apply to a ${current.kind}`);
      let over: Over[] = [];
      let view: SheetView | null | undefined;
      const answer = (): Artifact => {
        const told = over.length > 0 ? overwritten(current, over, parsed) : [];
        return { ...get(current.id), ...(told.length > 0 ? { over: told } : {}), ...(view === undefined ? {} : { view }) };
      };
      let edits: { ops: SheetOp[]; ids: string[]; view?: SheetView | null | undefined } = { ops: (parsed.ops ?? []) as SheetOp[], ids: parsed.opIds ?? [] };
      if (parsed.madeTo !== undefined) {
        if (current.kind !== "sheet") throw invalid(`madeTo is for the ops of a sheet; this artifact is ${current.kind}`);
        if (edits.ops.some((op) => "column" in op && typeof op.column === "string")) throw invalid("ops with madeTo name columns by number");
        const renumbered = renumbering(current, parsed.madeTo, { ...edits, view: parsed.view });
        if (!renumbered) {
          throw new SlateError("conflict", `artifact ${current.id} changed since revision ${parsed.madeTo}, and where these ops go now is not certain; read it again and retry`, {
            artifact: { ...summary(current), content: current.content },
          });
        }
        edits = renumbered;
        ({ over, view } = renumbered);
      }
      let moves: SheetMoves | null = null;
      const byOps = () => {
        const changed = applyWithMoves(parseSheet(current.content), edits.ops);
        moves = changed.moves;
        return changed.sheet;
      };
      const content = parsed.ops
        ? current.kind === "design"
          ? sized(serializeDesign(applyDesignOps(parseDesign(current.content), parsed.ops as DesignOp[], ctx.now())))
          : current.kind === "site"
            ? sized(serializeSite(applySiteOps(parseSite(current.content), parsed.ops as SiteOp[])), MAX_SITE_BYTES)
            : // All made already: what else is asked for is done all the same.
              edits.ops.length === 0
              ? current.content
              : sized(serializeSheet(byOps()))
        : parsed.edits
          ? stored(current.kind, applyEdits(current.content, parsed.edits))
          : parsed.content === undefined
            ? current.content
            : stored(kind, parsed.content);
      if (current.kind === "sheet" && kind === "sheet") moves ??= content === current.content ? {} : movesBetween(parseSheet(current.content), parseSheet(content));
      const itemId = parsed.itemId === undefined ? current.item_id : parsed.itemId === null ? null : itemIn(project.id, parsed.itemId);
      // Rows taken out and put back alike are others, though the text is the same.
      const rewritten = title !== current.title || content !== current.content || rekinded || !!moves?.rows || !!moves?.columns;
      const step = (revision: number) => {
        db.prepare("INSERT INTO sheet_changes (artifact_id, revision, made, author, moves, op_ids) VALUES (?, ?, ?, ?, ?, ?)").run(
          current.id,
          revision,
          rewritten ? 1 : 0,
          parsed.author ?? "agent",
          JSON.stringify(moves ?? {}),
          JSON.stringify(edits.ids),
        );
        // By how many there are: those that changed nothing take no revision. An edit made before one that is dropped is
        // refused; one that changed nothing and is sent again that late is told of what it goes over.
        db.prepare("DELETE FROM sheet_changes WHERE artifact_id = ?1 AND seq <= (SELECT seq FROM sheet_changes WHERE artifact_id = ?1 ORDER BY seq DESC LIMIT 1 OFFSET ?2)").run(current.id, MAX_SHEET_CHANGES);
      };
      // Made all the same: sent again, it is not to go over what is written after it.
      if (!rewritten && edits.ids.length > 0) step(current.revision);
      if (!rewritten && itemId === current.item_id) return answer();
      const now = ctx.now();
      const revision = rewritten ? current.revision + 1 : current.revision;
      db.prepare("UPDATE artifacts SET kind = ?, title = ?, content = ?, item_id = ?, revision = ?, updated_at = ? WHERE id = ?").run(kind, title, content, itemId, revision, now, current.id);
      if (rewritten && moves) step(revision);
      // A design's revision says which frames changed, so a change to one frame is its own revision.
      const designOps = current.kind === "design" ? (parsed.ops as DesignOp[] | undefined) : undefined;
      const quiet = !!designOps?.length && designOps.every((op) => op.op === "update_frame" && op.quiet === true);
      const frames = [...new Set(designOps?.map((op) => ("frame" in op ? String(op.frame) : "")) ?? [])];
      const siteNote = current.kind === "site" && parsed.ops ? describeSiteOps(parsed.ops as SiteOp[]) : undefined;
      const note = parsed.note ?? (rekinded ? `Changed from ${KIND_NAMES[current.kind]} to ${KIND_NAMES[kind]}` : undefined) ?? siteNote ?? (quiet ? `Changed what shows in frame ${frames.join(", ")}` : designOps ? describeDesignOps(designOps) : undefined);
      // A change of kind is no step of a run: what it was before stays in the history.
      // Nor is one that says which revision it goes on with, when another was written since: that one stays too.
      // Nor is one over a value of someone else: that may be the same user's, from another tab.
      const goesOn = typeof parsed.burst === "number" ? parsed.burst === current.revision : (parsed.burst ?? parsed.ops !== undefined);
      const burst = !rekinded && goesOn && !over.some((o) => o.revision === current.revision);
      if (rewritten) keep(current.id, revision, kind, title, content, parsed.author ?? "agent", note, now, burst, quiet && parsed.note === undefined && goesOn);
      ctx.emit("artifact.updated", { workspaceId: project.workspace_id, projectId: project.id, id: current.id, revision });
      return answer();
    });
  }

  /** Edits numbered on revision `madeTo` of a sheet, as they are to be made to it now; null when that is not certain. */
  function renumbering(current: Row, madeTo: number, edits: Parameters<typeof renumber>[0]): ReturnType<typeof renumber> {
    const steps = db
      .prepare("SELECT revision, made, author, moves, op_ids FROM sheet_changes WHERE artifact_id = ? AND (revision > ? OR (revision = ? AND made = 0)) ORDER BY seq")
      .all(current.id, madeTo, madeTo) as { revision: number; made: number; author: ArtifactAuthor; moves: string; op_ids: string }[];
    // One is missing where it was another kind for a while, or before slate kept them.
    if (steps.filter((s) => s.made).length !== current.revision - madeTo) return null;
    return renumber(
      edits,
      steps.map((s) => ({ revision: s.revision, made: s.made === 1, author: s.author, moves: JSON.parse(s.moves) as SheetMoves, ids: JSON.parse(s.op_ids) as string[] })),
      parseSheet(current.content),
      current.revision,
    );
  }

  /** What edits of a sheet went over, as its page tells: only values that were others. */
  function overwritten(before: Row, over: Over[], { ops, opIds }: { ops?: unknown[] | undefined; opIds?: string[] | undefined }): NonNullable<Artifact["over"]> {
    const sheets = new Map<number, Sheet | null>();
    const at = (revision: number) => {
      if (!sheets.has(revision)) {
        const content = revision === before.revision ? before.content : (db.prepare("SELECT content FROM artifact_revisions WHERE artifact_id = ? AND revision = ?").get(before.id, revision) as { content: string } | undefined)?.content;
        sheets.set(revision, content === undefined ? null : parseSheet(content));
      }
      return sheets.get(revision);
    };
    const { columns } = parseSheet(row(before.id).content);
    return over.flatMap((o) => {
      const value = at(o.revision)?.rows[o.was.row]?.[o.was.column];
      const op = ops?.[o.edit] as Extract<SheetOp, { op: "set" }>;
      if (value !== undefined && String(value ?? "") === String(op.value ?? "")) return [];
      return [{ ...(opIds ? { opId: opIds[o.edit]! } : {}), row: o.now.row + 1, column: columns[o.now.column]!.name, author: o.author, ...(value === undefined ? {} : { value }) }];
    });
  }

  /** The cards with an artifact ref to it, other than the one it is attached to. */
  function referencedBy(current: Row): Artifact["referencedBy"] {
    const rows = db
      .prepare(
        `SELECT i.id, i.number, i.project_id, i.title, i.status, p.key AS project_key, MIN(r.created_at) AS since, MIN(r.rowid) AS seq
         FROM refs r JOIN items i ON i.id = r.item_id JOIN projects p ON p.id = i.project_id
         WHERE r.type = 'artifact' AND r.target = ? AND i.id IS NOT ?
         GROUP BY i.id ORDER BY since, seq`,
      )
      .all(current.id, current.item_id) as { id: string; number: number | null; project_id: string; title: string; status: string; project_key: string | null }[];
    return rows.map((r) => ({ id: r.id, key: itemKey(r.project_key, r.number), projectId: r.project_id, title: r.title, status: r.status }));
  }

  /** The artifact as it is, or as it was at `revision` (its kind, title and content then; the rest as now). */
  function get(id: string, revision?: number): Artifact {
    const current = row(id);
    const artifact: Artifact = { ...summary(current), content: current.content, referencedBy: referencedBy(current) };
    if (revision === undefined || revision === current.revision) return artifact;
    const old = db.prepare("SELECT kind, title, content, author, created_at FROM artifact_revisions WHERE artifact_id = ? AND revision = ?").get(current.id, revision) as
      | { kind: string; title: string; content: string; author: string; created_at: string }
      | undefined;
    if (!old) throw notFound(`revision ${revision} of artifact`, id);
    return { ...artifact, kind: old.kind as ArtifactKind, title: old.title, content: old.content, revision, author: old.author as ArtifactAuthor, size: bytes(old.content), updatedAt: old.created_at };
  }

  /** The project's artifacts, or one item's, most recently changed first; without their content. */
  function list(input: ArtifactListInput): ArtifactSummary[] {
    const parsed = parse(artifactListSchema, input);
    const project = projectRow(store, parsed.projectId);
    const params: string[] = [project.id];
    let where = "a.project_id = ?";
    if (parsed.itemId !== undefined) {
      where += " AND a.item_id = ?";
      params.push(resolveItemId(store, parsed.itemId, project.id));
    }
    return (db.prepare(`${select(false)} WHERE ${where} ORDER BY a.updated_at DESC, a.id`).all(...params) as unknown as Row[]).map(summary);
  }

  /** The kept revisions, newest first. */
  function revisions(id: string): ArtifactRevision[] {
    const current = row(id);
    return db
      .prepare(
        "SELECT revision, kind, title, author, note, LENGTH(CAST(content AS BLOB)) AS size, created_at AS createdAt FROM artifact_revisions WHERE artifact_id = ? ORDER BY revision DESC",
      )
      .all(current.id) as unknown as ArtifactRevision[];
  }

  /** Make an earlier revision the current one, as a new revision: nothing in between is lost. */
  function restore(input: ArtifactRestoreInput): Artifact {
    const parsed = parse(artifactRestoreSchema, input);
    return store.tx(() => {
      const old = get(parsed.id, parsed.revision);
      return update({ id: parsed.id, kind: old.kind, title: old.title, content: old.content, author: parsed.author ?? "user", note: `Restored revision ${parsed.revision}` });
    });
  }

  /**
   * To another project, with its revisions: it takes that project's next number (ME-A2 becomes SLT-A7; the old key
   * still opens it), and leaves the item it was attached to, which stays behind, for `itemId` there if given.
   */
  function move(input: ArtifactMoveInput): Artifact {
    const parsed = parse(artifactMoveSchema, input);
    return store.tx(() => {
      const current = row(parsed.id);
      const from = projectRow(store, current.project_id);
      const to = projectRow(store, parsed.projectId);
      if (to.id === from.id) {
        if (parsed.itemId === undefined) return get(current.id);
        return update({ id: current.id, itemId: parsed.itemId, author: "user" });
      }
      const itemId = parsed.itemId == null ? null : itemIn(to.id, parsed.itemId);
      // Its key here still opens it.
      if (current.number !== null)
        db.prepare("INSERT OR IGNORE INTO artifact_old_keys (project_id, number, artifact_id) VALUES (?, ?, ?)").run(current.project_id, current.number, current.id);
      db.prepare("UPDATE artifacts SET project_id = ?, number = ?, item_id = ?, updated_at = ? WHERE id = ?").run(to.id, takeArtifactNumber(store, to.id), itemId, ctx.now(), current.id);
      if (focus?.artifactId === current.id) focus = null;
      ctx.emit("artifact.deleted", { workspaceId: from.workspace_id, projectId: from.id, id: current.id });
      ctx.emit("artifact.created", { workspaceId: to.workspace_id, projectId: to.id, id: current.id, revision: current.revision });
      return get(current.id);
    });
  }

  function remove(id: string): void {
    store.tx(() => {
      const current = row(id);
      const project = projectRow(store, current.project_id);
      db.prepare("DELETE FROM artifacts WHERE id = ?").run(current.id);
      ctx.emit("artifact.deleted", { workspaceId: project.workspace_id, projectId: project.id, id: current.id });
    });
  }

  /**
   * The frame of a design the user has open on its own, as the page last said (kept in memory: a restart forgets it).
   * An agent asked to "make it rounder" reads it to know which frame "it" is.
   */
  let focus: { artifactId: string; frame: string; selection: FocusSelection | null; since: string; last: (FocusSelection & { at: string }) | null } | null = null;

  /** The page says which frame is open (`frame`), or that none is (null), and which shape of it is selected. */
  function setFocus(ref: string, frame: string | null, selection: FocusSelection | null = null): void {
    const current = row(ref);
    if (frame === null) {
      if (focus?.artifactId === current.id) focus = null;
      return;
    }
    if (current.kind !== "design") throw invalid(`artifact ${ref} is ${current.kind}; only a design has frames to focus`);
    const shape = selection
      ? { path: String(selection.path).slice(0, 200), name: String(selection.name).slice(0, 120), kind: String(selection.kind).slice(0, 40), markup: String(selection.markup).slice(0, 4000) }
      : null;
    // The last shape selected in this frame is kept after it is let go, so "the selected shape" still resolves.
    const same = focus?.artifactId === current.id && focus.frame === frame;
    const last = shape ? { ...shape, at: ctx.now() } : same ? focus!.last : null;
    const since = same && focus ? focus.since : ctx.now();
    focus = { artifactId: current.id, frame, selection: shape, since, last };
  }

  /** The focused frame, with its artifact, or null. A frame no longer on the board is no focus. */
  function focused(): {
    artifact: ArtifactSummary;
    frame: { id: string; name: string; kind: string; width: number; height: number; iterations: number };
    selection: FocusSelection | null;
    last_selection: (FocusSelection & { at: string }) | null;
    since: string;
  } | null {
    if (!focus) return null;
    let current: Row;
    try {
      current = row(focus.artifactId);
    } catch {
      focus = null;
      return null;
    }
    // It may have become something else since.
    if (current.kind !== "design") return null;
    const frame = parseDesign(current.content).frames.find((f) => f.id === focus!.frame);
    if (!frame) return null;
    return {
      artifact: summary(current),
      frame: { id: frame.id, name: frame.name, kind: frame.kind, width: frame.width, height: frame.height, iterations: frame.iterations.length },
      selection: focus.selection,
      last_selection: focus.selection ? null : focus.last,
      since: focus.since,
    };
  }

  return { create, update, get, list, revisions, restore, move, remove, setFocus, focused };
}

export type ArtifactService = ReturnType<typeof createArtifactService>;
