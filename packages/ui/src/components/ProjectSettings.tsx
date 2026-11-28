import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type ProjectDetail, api } from "../api";
import { ConfirmDelete } from "./ConfirmDelete";
import { LineField } from "./LineField";
import styles from "./Settings.module.css";

interface Props {
  project: ProjectDetail;
  onDeleted: () => void;
}

/** Rename, describe, archive or delete the current project. */
export function ProjectSettings({ project, onDeleted }: Props) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ predicate: (q) => ["projects", "project", "board", "items", "workspaces"].includes(String(q.queryKey[0])) });
  const run = (fn: () => Promise<unknown>, after?: () => void) => {
    setError(null);
    fn().then(
      async () => {
        after?.();
        await refresh();
      },
      (err: unknown) => setError(err instanceof Error ? err.message : String(err)),
    );
  };

  return (
    <div className={styles.stack}>
      <div className={styles.form}>
        <div className="label">Name</div>
        <LineField value={project.name} label="Project name" onSave={(name) => run(() => api.updateProject(project.id, { name }))} />
      </div>
      <div className={styles.form}>
        <div className="label">Key</div>
        <LineField
          value={project.key ?? ""}
          label="Project key"
          placeholder="SLT"
          onSave={(key) => run(() => api.updateProject(project.id, { key }))}
        />
        <p className="caption">
          2 to 5 letters; items are {project.key ?? "KEY"}-1, {project.key ?? "KEY"}-2… The old key keeps working after a change.
        </p>
      </div>
      <div className={styles.form}>
        <div className="label">Description</div>
        <LineField
          value={project.description ?? ""}
          label="Project description"
          placeholder="What this project is"
          allowEmpty
          onSave={(description) => run(() => api.updateProject(project.id, { description: description || null }))}
        />
      </div>
      <div className={styles.form}>
        <label className={styles.inline}>
          <input
            type="checkbox"
            checked={project.gitTransitions}
            onChange={(e) => run(() => api.updateProject(project.id, { gitTransitions: e.target.checked }))}
          />
          Move items from git activity
        </label>
        <p className="caption">
          A commit that names an item (slate: {project.key ?? "KEY"}-12) moves it from not started to the first active column; once that
          commit is on the default branch, to the first review column. Checked every minute; nothing moves backwards.
        </p>
      </div>
      <div className={styles.form}>
        <label className={styles.inline}>
          <input
            type="checkbox"
            checked={project.roadmapFile !== null}
            onChange={(e) => run(() => api.updateProject(project.id, { roadmapFile: e.target.checked ? "docs/ROADMAP.md" : null }))}
          />
          Keep the board as a file in the repository
        </label>
        {project.roadmapFile !== null && (
          <LineField value={project.roadmapFile} label="Roadmap file" onSave={(file) => run(() => api.updateProject(project.id, { roadmapFile: file }))} />
        )}
        <p className="caption">
          slate rewrites it in the board-file format after each change (slate import reads it back). It never commits, and never writes over a hand
          edit: slate doctor tells you to import it.
        </p>
      </div>
      <div className={styles.inline}>
        <button type="button" className="btn" onClick={() => run(() => api.updateProject(project.id, { archived: !project.archived }))}>
          {project.archived ? "Unarchive project" : "Archive project"}
        </button>
        <ConfirmDelete label="Delete project" onConfirm={() => run(() => api.deleteProject(project.id), onDeleted)} />
      </div>
      <p className="caption">
        {project.archived ? "Archived: listed under Show archived in the sidebar. " : "Archiving hides the project behind Show archived in the sidebar. "}
        Deleting removes the project and its items from slate; the repository at <span className="mono">{project.path}</span> is untouched.
      </p>
      {error && <p className={styles.error}>{error}</p>}
    </div>
  );
}
