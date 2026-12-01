/**
 * The personal space: a place for artifacts that belong to no repository. It is an ordinary workspace and project, so
 * keys (ME-A1), addresses (/ME/artifacts), events and revisions work as for any project, marked `personal` so the UI
 * shows it as a space of artifacts rather than a board. It lives in $SLATE_HOME/personal and is made the first time it
 * is asked for; it is never made behind the user's back by reading.
 */
import { mkdirSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { keyTaken, setProjectKey, suggestKey } from "../keys.js";
import type { Store } from "../store.js";
import type { ProjectDetail } from "../types.js";
import type { Ctx } from "./context.js";
import type { ProjectService } from "./projects.js";

/** The key it gets when free: short, and reads as what it is. */
export const PERSONAL_KEY = "ME";

function defaultRoot(store: Store): string {
  return store.path ? path.join(path.dirname(store.path), "personal") : mkdtempSync(path.join(os.tmpdir(), "slate-personal-"));
}

export function createPersonalService(ctx: Ctx, projects: ProjectService, root?: string) {
  const { store } = ctx;
  const db = store.db;

  /** The personal space's project, or null while it has not been made. */
  function find(): ProjectDetail | null {
    const row = db.prepare("SELECT id FROM projects WHERE personal = 1 ORDER BY created_at LIMIT 1").get() as { id: string } | undefined;
    return row ? projects.get(row.id) : null;
  }

  /**
   * The personal space, made now if it is not there yet. Its workspace is written directly: its folder is slate's
   * own, and must not be refused because a workspace of the user's (their home, say) happens to contain it.
   */
  function ensure(): ProjectDetail {
    const found = find();
    if (found) return found;
    const dir = root ?? defaultRoot(store);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const id = store.tx(() => {
      const now = ctx.now();
      const taken = (name: string, table: "workspaces" | "projects") => db.prepare(`SELECT 1 FROM ${table} WHERE name = ?`).get(name) !== undefined;
      const workspaceId = ctx.newId();
      db.prepare("INSERT INTO workspaces (id, name, root_path, personal, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)").run(
        workspaceId,
        taken("Personal", "workspaces") ? "Personal space" : "Personal",
        dir,
        now,
        now,
      );
      const projectId = ctx.newId();
      db.prepare("INSERT INTO projects (id, workspace_id, name, path, description, personal, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)").run(
        projectId,
        workspaceId,
        "Personal",
        dir,
        "Artifacts that belong to no repository.",
        now,
        now,
      );
      setProjectKey(store, projectId, keyTaken(store, PERSONAL_KEY) ? suggestKey("Personal", (k) => keyTaken(store, k)) : PERSONAL_KEY);
      ctx.emit("workspace.created", { workspaceId, id: workspaceId });
      ctx.emit("project.created", { workspaceId, projectId, id: projectId });
      return projectId;
    });
    return projects.get(id);
  }

  return { find, ensure };
}

export type PersonalService = ReturnType<typeof createPersonalService>;
