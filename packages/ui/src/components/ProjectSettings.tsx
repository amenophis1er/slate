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
        <div className="label">Description</div>
        <LineField
          value={project.description ?? ""}
          label="Project description"
          placeholder="What this project is"
          allowEmpty
          onSave={(description) => run(() => api.updateProject(project.id, { description: description || null }))}
        />
      </div>
      <div className={styles.inline}>
        <button type="button" className="btn" onClick={() => run(() => api.updateProject(project.id, { archived: !project.archived }))}>
          {project.archived ? "Unarchive project" : "Archive project"}
        </button>
        <ConfirmDelete label="Delete project" onConfirm={() => run(() => api.deleteProject(project.id), onDeleted)} />
      </div>
      <p className="caption">
        {project.archived ? "Archived: listed under Show archived in the sidebar. " : "Archiving hides the project behind Show archived in the sidebar. "}
        Deleting removes the project and its items from roadboard; the repository at <span className="mono">{project.path}</span> is untouched.
      </p>
      {error && <p className={styles.error}>{error}</p>}
    </div>
  );
}
