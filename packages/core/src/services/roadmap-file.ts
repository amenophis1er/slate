import { createHash } from "node:crypto";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { idSchema } from "../schemas.js";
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
    db.prepare("UPDATE projects SET roadmap_hash = ?1, roadmap_number = ?2 WHERE id = ?3 AND (roadmap_hash IS NOT ?1 OR roadmap_number IS NOT ?2)").run(sha(md), project.next_number, project.id);
    // Each time, also when the text is the one it was: a relation may have been taken away and made again.
    db.prepare(
      `UPDATE item_links SET in_roadmap = 1 WHERE in_roadmap = 0 AND kind = 'relates'
         AND from_id IN (SELECT id FROM items WHERE project_id = ?1) AND to_id IN (SELECT id FROM items WHERE project_id = ?1)`,
    ).run(project.id);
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

  /** Whether `text`, about to be imported, is this project's roadmap file as it is on disk, with changes slate did not make. */
  function holdsEdit(projectId: string, text: string): boolean {
    const at = locate(projectId);
    if (!at || sha(text) === at.project.roadmap_hash) return false;
    const content = contentOf(at.abs);
    return content !== null && lf(content) === lf(text);
  }

  /**
   * The board has taken in all of `text`, so the file may be written over while it says exactly that: one edited again
   * since, or changed by a git checkout, has another hash. Written now if it can be, else with the board's next change.
   */
  function settle(projectId: string, text: string): void {
    db.prepare("UPDATE projects SET roadmap_hash = ? WHERE id = ?").run(sha(text), projectId);
    try {
      sync(projectId);
    } catch {}
  }

  /** Projects that keep a roadmap file. */
  function enabled(): string[] {
    return (db.prepare("SELECT id FROM projects WHERE roadmap_file IS NOT NULL AND archived = 0").all() as { id: string }[]).map((r) => r.id);
  }

  return { status, sync, holdsEdit, settle, enabled };
}

export type RoadmapFileService = ReturnType<typeof createRoadmapFileService>;
