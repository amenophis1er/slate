import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type ArchRun, type ProjectDetail, api } from "../api";
import { stamp } from "../time";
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
          <input type="checkbox" checked={project.artifactCdns} onChange={(e) => run(() => api.updateProject(project.id, { artifactCdns: e.target.checked }))} />
          Let pages and designs load from public CDNs
        </label>
        <p className="caption">
          Web pages and designs of this project may load libraries, styles and fonts from cdnjs, jsDelivr, unpkg and Google Fonts. They
          still load nothing from anywhere else, and cannot send data anywhere. Off, everything a page uses must be inside it.
        </p>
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
      <div className={styles.form}>
        <label className={styles.inline}>
          <input type="checkbox" checked={project.archAuto} onChange={(e) => run(() => api.updateProject(project.id, { archAuto: e.target.checked }))} />
          Keep the architecture views in the repository
        </label>
        <p className="caption">
          slate regenerates <span className="mono-sm">docs/architecture</span> (facts.json, the views and flows) in the background when the
          checked-out commit changes, for you to commit. It never commits, and leaves the component descriptions to /slate:arch. Off, a
          TypeScript or JavaScript project's views are kept in slate's own copy (<span className="mono-sm">~/.slate/arch</span>), outside the
          repository, unless it has a <span className="mono-sm">docs/architecture</span> of its own.
        </p>
        {project.archAuto && <p className="caption">{archRunLine(project.archRun)}</p>}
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

/** The last automatic run, one line. */
export function archRunLine(run: ArchRun | null) {
  if (!run) return "Not run yet: it runs within seconds, once the repository has a commit.";
  const at = run.head ? (
    <>
      <span className="mono-sm">{run.head.slice(0, 7)}</span>, {stamp(run.at, true)}
    </>
  ) : (
    stamp(run.at, true)
  );
  if (run.state === "skipped") return <>TypeScript 7 could not be loaded: reinstall slate (npm i -g slateboard), which installs it. Checked at {at}.</>;
  if (run.state === "failed") return <>Failed at {at}: {run.reason}</>;
  return run.reason ? <>Generated at {at}; slate arch check still reports: {run.reason}</> : <>Generated at {at}.</>;
}
