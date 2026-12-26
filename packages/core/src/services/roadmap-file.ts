import { createHash } from "node:crypto";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { idSchema } from "../schemas.js";
import { type BoardFileDocument, parseBoard } from "./board-format.js";
import { type Ctx, parse } from "./context.js";
import type { ExportService } from "./export.js";
import { resolveInside } from "./refs.js";
import { type ProjectRow, projectRow } from "./rows.js";

export const DEFAULT_ROADMAP_FILE = "docs/ROADMAP.md";

/**
 * - off: no roadmap file for this project;
 * - current: the file holds the board;
 * - stale: the board changed and the file is behind (written on the next sync);
 * - edited: the file is not as slate last wrote it, or as the board last took it in whole (see `settle`): changed by
 *   hand or by git, or there before slate kept it. slate import it, or delete it to have it written afresh;
 * - missing: slate wrote it before and it is gone (written again on the next sync).
 */
export type RoadmapState = "off" | "current" | "stale" | "edited" | "missing";

export interface RoadmapStatus {
  state: RoadmapState;
  /** Relative to the project root. */
  file: string | null;
  path: string | null;
}

// Line endings are git's or the editor's to choose: a file is compared, and known again, without them.
const lf = (text: string) => text.replace(/\r\n/g, "\n");
const sha = (text: string) => createHash("sha256").update(lf(text)).digest("hex");

/** A link as a board file lists it, under `item`: its blocker, or the other end of a relation. */
export const listing = (kind: "blocks" | "relates", item: string, other: string) => `${kind} ${item} ${other}`;

/** The same link, as the other end of a relation lists it; a blocker is listed at one end only. */
const turned = (way: string) => {
  const [kind, item, other] = way.split(" ") as [string, string, string];
  return kind === "relates" ? listing(kind, other, item) : way;
};

/** Marks, among the links on record, an item that an import of the file made: its number is newer than the file, and it is not. */
export const restoredItem = (id: string) => `item ${id}`;
const isMark = (key: string) => key.startsWith("item ");

/** All the links a board file lists; `idOf` gives the id of an item, null for a line that has none. */
export function listings(doc: BoardFileDocument, idOf: (entry: BoardFileDocument["sections"][number]["items"][number]) => string | null = (e) => e.id): string[] {
  return doc.sections.flatMap((s) =>
    s.items.flatMap((entry) => {
      const id = idOf(entry);
      if (!id) return [];
      return [...entry.blockedBy.map((other) => listing("blocks", id, other)), ...entry.relates.map((other) => listing("relates", id, other))];
    }),
  );
}

/**
 * The opt-in roadmap file (`projects.roadmap_file`): the project's board file kept in its repository.
 * `sync` writes it only when the board's export differs from the file, and never over a hand edit
 * (a file whose hash is neither of what slate last wrote nor of what the board last took in whole). Nothing is committed.
 */
export function createRoadmapFileService(ctx: Ctx, exporter: ExportService) {
  const { store } = ctx;
  const db = store.db;

  function locate(projectId: string) {
    const project = projectRow(store, parse(idSchema, projectId));
    if (!project.roadmap_file) return null;
    return { project, file: project.roadmap_file, abs: resolveInside(project.path, project.roadmap_file) };
  }

  const contentOf = (abs: string): string | null => (existsSync(abs) ? readFileSync(abs, "utf8") : null);

  /** The file beside the board's export. The file is read once, last: all that follows is about this content. */
  function look(at: NonNullable<ReturnType<typeof locate>>) {
    const md = exporter.project(at.project.id);
    const content = contentOf(at.abs);
    const hash = at.project.roadmap_hash;
    let state: RoadmapState;
    // A file that already matches the board is not worth a warning, whoever wrote it.
    if (content !== null && lf(content) === lf(md)) state = "current";
    else if (content === null) state = hash ? "missing" : "stale";
    else state = sha(content) === hash ? "stale" : "edited";
    return { md, content, state };
  }

  /** The file holds `md`, the board as `project` was read with it. */
  function remember(project: ProjectRow, md: string): void {
    // The links each time, also when the text is the one it was: one may have been taken away and made again.
    db.prepare(
      `UPDATE projects SET roadmap_hash = ?1, roadmap_number = ?2, roadmap_links = ?3
         WHERE id = ?4 AND (roadmap_hash IS NOT ?1 OR roadmap_number IS NOT ?2 OR roadmap_links IS NOT ?3)`,
    ).run(sha(md), project.next_number, linksOf(project.id, md), project.id);
  }

  /** When each link of the project's items was made, by the ways a file can list it. */
  function madeAt(projectId: string): Map<string, string> {
    const rows = db
      .prepare(
        `SELECT from_id, to_id, kind, created_at FROM item_links
           WHERE from_id IN (SELECT id FROM items WHERE project_id = ?1) OR to_id IN (SELECT id FROM items WHERE project_id = ?1)`,
      )
      .all(projectId) as { from_id: string; to_id: string; kind: "blocks" | "relates"; created_at: string }[];
    const made = new Map<string, string>();
    for (const l of rows) {
      made.set(listing(l.kind, l.to_id, l.from_id), l.created_at);
      if (l.kind === "relates") made.set(listing(l.kind, l.from_id, l.to_id), l.created_at);
    }
    return made;
  }

  /** What `projects.roadmap_links` holds for a file that says `text`; null when it cannot be read. */
  function linksOf(projectId: string, text: string): string | null {
    let listed: string[];
    try {
      listed = listings(parseBoard(text));
    } catch {
      return null;
    }
    // One the board has removed keeps the time it had, by which it is still known as removed.
    const [made, before] = [madeAt(projectId), known(projectRow(store, projectId))];
    return JSON.stringify(Object.fromEntries(listed.map((key) => [key, made.get(key) ?? before?.get(key) ?? before?.get(turned(key)) ?? ""])));
  }

  const known = (project: ProjectRow) =>
    project.roadmap_links === null ? null : new Map(Object.entries(JSON.parse(project.roadmap_links) as Record<string, string>));

  /**
   * The links the file held before anyone edited it, each with when it was made, "" for one it may have held: null when
   * none of that is known, undefined when the project keeps no roadmap file.
   */
  function listed(projectId: string): Map<string, string> | null | undefined {
    const project = projectRow(store, projectId);
    return project.roadmap_file ? known(project) : undefined;
  }

  /**
   * An import took in what the file says of links, whatever becomes of the file: those it lists (`now`) are known
   * from here on, and one it no longer lists stays known only while the board has it. When what the file held is not
   * known, or it is a `later` export than slate last saw, it may have held any other link of the board that this import
   * has not `added`. `unlinked`: those it left out as removed on the board, which stay known as that. `created`: the items
   * it made.
   */
  function relist(projectId: string, now: string[], later: boolean, added: string[], unlinked: string[], created: string[]): void {
    const before = listed(projectId);
    if (before === undefined) return;
    const made = madeAt(projectId);
    const lists = new Set(now);
    // By link, not by end: a relation may have moved from one item's line to the other's.
    const links = new Map([...(before ?? [])].filter(([key]) => isMark(key) || made.has(key) || lists.has(key) || lists.has(turned(key))));
    const fromFile = new Set(created);
    const leftOut = new Set(unlinked);
    for (const key of now) {
      if (made.has(key)) links.set(key, made.get(key)!);
      // Not linked again for a conflict. In a later export, or one not known, or of an item that is back, it is not known
      // as unlinked on the board, and the next import is to say the same, of the same ends the file has listed.
      else if (!leftOut.has(key) && (before === null || later || (links.has(key) && key.split(" ").some((id) => fromFile.has(id))))) for (const way of links.has(key) && links.has(turned(key)) ? [key, turned(key)] : [key]) links.set(way, "");
    }
    for (const id of created) links.set(restoredItem(id), "");
    if (before === null || later) {
      const fresh = new Set(added);
      for (const key of made.keys()) if (!links.has(key) && !fresh.has(key)) links.set(key, "");
    }
    db.prepare("UPDATE projects SET roadmap_links = ? WHERE id = ?").run(JSON.stringify(Object.fromEntries(links)), projectId);
  }

  function status(projectId: string): RoadmapStatus {
    const at = locate(projectId);
    if (!at) return { state: "off", file: null, path: null };
    const { md, state } = look(at);
    // Whoever wrote it (`slate export -o` does), it is the board's text from here on.
    if (state === "current") remember(at.project, md);
    return { state, file: at.file, path: at.abs };
  }

  /**
   * Puts `md` in the place of the file, unless it no longer holds `seen`. The text is written beside it first and the
   * file read again last, so an edit saved meanwhile is found; between that read and the rename there is no work. The
   * file keeps its mode and its line endings.
   */
  function replace(abs: string, seen: string | null, md: string): boolean {
    mkdirSync(path.dirname(abs), { recursive: true });
    // A link stays one (unless what it points to is gone: then the file takes its place), and a file that may not be
    // written is not replaced either.
    const real = existsSync(abs) ? realpathSync(abs) : abs;
    if (seen !== null) accessSync(real, constants.W_OK);
    const beside = path.join(path.dirname(real), `.${path.basename(real)}.${process.pid}.tmp`);
    try {
      const crlf = seen !== null && seen.includes("\r\n") && !/(^|[^\r])\n/.test(seen);
      // Nobody else's to read until it has the file's mode.
      writeFileSync(beside, crlf ? lf(md).replace(/\n/g, "\r\n") : md, seen === null ? {} : { mode: 0o600 });
      if (seen !== null) chmodSync(beside, statSync(real).mode & 0o777);
      if (contentOf(abs) !== seen) return false;
      renameSync(beside, real);
      return true;
    } finally {
      rmSync(beside, { force: true });
    }
  }

  /** Writes the file when it is behind the board; returns the state after. An edited file is left alone. */
  function sync(projectId: string): RoadmapStatus {
    const at = locate(projectId);
    if (!at) return status(projectId);
    const { md, content, state } = look(at);
    if (state === "edited" || (state !== "current" && !replace(at.abs, content, md))) return { state: "edited", file: at.file, path: at.abs };
    remember(at.project, md);
    return { state: "current", file: at.file, path: at.abs };
  }

  /** Whether `text`, about to be imported, is this project's roadmap file as it is on disk. */
  function holds(projectId: string, text: string): boolean {
    const at = locate(projectId);
    const content = at && contentOf(at.abs);
    return typeof content === "string" && lf(content) === lf(text);
  }

  /** As `holds`, with changes slate did not make. */
  const holdsEdit = (projectId: string, text: string): boolean => sha(text) !== projectRow(store, projectId).roadmap_hash && holds(projectId, text);

  /**
   * The board has taken in all of `text`, so the file may be written over while it says exactly that: one edited again
   * since, or changed by a git checkout, has another hash. Written now if it can be, else with the board's next change.
   */
  function settle(projectId: string, text: string): void {
    const marks = [...(listed(projectId) ?? [])].filter(([key]) => isMark(key));
    const links = linksOf(projectId, text);
    // The marks go with the project's number, which the write below brings up to date.
    const both = links && JSON.stringify({ ...(JSON.parse(links) as Record<string, string>), ...Object.fromEntries(marks) });
    db.prepare("UPDATE projects SET roadmap_hash = ?, roadmap_links = ? WHERE id = ?").run(sha(text), both, projectId);
    try {
      sync(projectId);
    } catch {}
  }

  /** Projects that keep a roadmap file. */
  function enabled(): string[] {
    return (db.prepare("SELECT id FROM projects WHERE roadmap_file IS NOT NULL AND archived = 0").all() as { id: string }[]).map((r) => r.id);
  }

  return { status, sync, holds, holdsEdit, listed, relist, settle, enabled };
}

export type RoadmapFileService = ReturnType<typeof createRoadmapFileService>;
