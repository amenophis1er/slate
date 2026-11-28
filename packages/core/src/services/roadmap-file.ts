import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { idSchema } from "../schemas.js";
import { type Ctx, parse } from "./context.js";
import type { ExportService } from "./export.js";
import { resolveInside } from "./refs.js";
import { projectRow } from "./rows.js";

export const DEFAULT_ROADMAP_FILE = "docs/ROADMAP.md";

/**
 * - off: no roadmap file for this project;
 * - current: the file holds the board;
 * - stale: the board changed and the file is behind (written on the next sync);
 * - edited: the file changed by hand since slate last wrote it (slate import it, or turn the file off and on);
 * - missing: slate wrote it before and it is gone (written again on the next sync).
 */
export type RoadmapState = "off" | "current" | "stale" | "edited" | "missing";

export interface RoadmapStatus {
  state: RoadmapState;
  /** Relative to the project root. */
  file: string | null;
  path: string | null;
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * The opt-in roadmap file (`projects.roadmap_file`): the project's board file kept in its repository.
 * `sync` writes it only when the board's export differs from the file, and never over a hand edit
 * (a file whose hash is not the one slate last wrote). Nothing is committed.
 */
export function createRoadmapFileService(ctx: Ctx, exporter: ExportService) {
  const { store } = ctx;
  const db = store.db;

  function locate(projectId: string) {
    const project = projectRow(store, parse(idSchema, projectId));
    if (!project.roadmap_file) return null;
    return { project, file: project.roadmap_file, abs: resolveInside(project.path, project.roadmap_file) };
  }

  function status(projectId: string): RoadmapStatus {
    const at = locate(projectId);
    if (!at) return { state: "off", file: null, path: null };
    const base = { file: at.file, path: at.abs };
    if (!existsSync(at.abs)) return { ...base, state: at.project.roadmap_hash ? "missing" : "stale" };
    const content = readFileSync(at.abs, "utf8");
    if (at.project.roadmap_hash && sha(content) !== at.project.roadmap_hash) {
      // A file that already matches the board is not worth a warning, whoever wrote it.
      return { ...base, state: content === exporter.project(projectId) ? "current" : "edited" };
    }
    return { ...base, state: content === exporter.project(projectId) ? "current" : "stale" };
  }

  /** Writes the file when it is behind the board; returns the state after. An edited file is left alone. */
  function sync(projectId: string): RoadmapStatus {
    const now = status(projectId);
    if (now.state !== "stale" && now.state !== "missing") return now;
    const md = exporter.project(projectId);
    mkdirSync(path.dirname(now.path!), { recursive: true });
    writeFileSync(now.path!, md);
    db.prepare("UPDATE projects SET roadmap_hash = ? WHERE id = ?").run(sha(md), projectId);
    return { ...now, state: "current" };
  }

  /** Projects that keep a roadmap file. */
  function enabled(): string[] {
    return (db.prepare("SELECT id FROM projects WHERE roadmap_file IS NOT NULL AND archived = 0").all() as { id: string }[]).map((r) => r.id);
  }

  return { status, sync, enabled };
}

export type RoadmapFileService = ReturnType<typeof createRoadmapFileService>;
