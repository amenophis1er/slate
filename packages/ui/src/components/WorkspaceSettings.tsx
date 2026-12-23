import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ApiError, type ScanCandidate, type WorkspaceWithCounts, api } from "../api";
import { Button } from "../vendor/strata";
import { ConfirmDelete } from "./ConfirmDelete";
import { NewProjectForm } from "./NewProjectForm";
import { NewWorkspaceForm } from "./NewWorkspaceForm";
import { Fields } from "./ProjectSettings";
import styles from "./Settings.module.css";

interface Props {
  workspaces: WorkspaceWithCounts[];
  currentId: string | null;
  onSelect: (id: string) => void;
  /** Opens a project just created here. */
  onProject: (id: string) => void;
  /** Asked for by the palette: the new-project form takes the focus, then says so. */
  newProject: boolean;
  onNewProject: () => void;
  /** A workspace was deleted; `kept` are slate's folders that stay, as there are files in them. */
  onDeleted: (kept: string[]) => void;
  /** The workspace's default statuses, after its details. */
  children?: ReactNode;
}

const count = (n: number) => `${n} ${n === 1 ? "project" : "projects"}`;

/** Rename or move the current workspace, switch and create workspaces, create a project, scan for git repositories and register them as projects. */
export function WorkspaceSettings({ workspaces, currentId, onSelect, onProject, newProject, onNewProject, onDeleted, children }: Props) {
  const qc = useQueryClient();
  const [candidates, setCandidates] = useState<ScanCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = workspaces.find((w) => w.id === currentId);

  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      return undefined;
    }
  };
  const refresh = () => qc.invalidateQueries({ predicate: (q) => ["workspaces", "projects", "project", "board"].includes(String(q.queryKey[0])) });

  const remove = async () => {
    const deleted = current && (await run(() => api.deleteWorkspace(current.id)));
    if (!deleted) return;
    onDeleted(deleted.keptFolders ?? []);
    setCandidates(null);
    const next = workspaces.find((w) => w.id !== current.id);
    await refresh();
    if (next) onSelect(next.id);
  };
  const scan = async () => {
    if (current) setCandidates((await run(() => api.scanWorkspace(current.id))) ?? null);
  };
  const register = async (list: ScanCandidate[]) => {
    if (!current) return;
    for (const c of list) {
      if (!(await run(() => api.createProject({ workspaceId: current.id, name: c.name, path: c.path })))) break;
    }
    await refresh();
    await scan();
  };

  const unregistered = candidates?.filter((c) => !c.registered) ?? [];
  const failure = error && (
    <p role="alert" className={styles.error}>
      {error}
    </p>
  );
  return (
    <>
      {current && !current.personal && (
        <div className="st-pref-group">
          <h2>New project</h2>
          <p className="st-artifact-note">
            A name is enough: a trip, hiring or a client before there is code needs no repository. For one that has code, give its folder under{" "}
            {current.rootPath}.
          </p>
          <NewProjectForm key={current.id} workspaceId={current.id} onCreated={onProject} focus={newProject} onFocused={onNewProject} />
        </div>
      )}

      {current && (
        <Fields
          key={current.id}
          heading="Workspace details"
          save="Save workspace details"
          fields={[
            { name: "name", label: "Workspace name", value: current.name },
            { name: "rootPath", label: "Folder", value: current.rootPath, mono: true },
          ]}
          onSave={async (changed) => {
            await api.updateWorkspace(current.id, changed);
            await refresh();
          }}
        >
          <p className="st-artifact-note">
            {current.missing ? "The folder is not there any more: if it moved, give its new place. " : "Change the folder only when it moved; nothing on disk moves. "}
            Its projects move with it, at the same place inside.
          </p>
        </Fields>
      )}

      {children}

      <div className="st-pref-group">
        <h2>Workspaces</h2>
        {workspaces.length === 0 && <p>No workspaces yet. Create one for a directory that holds your repositories.</p>}
        {workspaces.map((w) => (
          <button key={w.id} type="button" className={`st-pref-link ${styles.workspace}`} aria-current={w.id === currentId} onClick={() => onSelect(w.id)}>
            <strong>{w.name}</strong>
            <code>{w.rootPath}</code>
            <span>{count(w.projectCount)}</span>
            <ChevronRight aria-hidden />
          </button>
        ))}
        <div className={styles.create}>
          <h3>New workspace</h3>
          <NewWorkspaceForm onCreated={onSelect} bare />
        </div>
      </div>

      {current && (
        <div className="st-pref-group">
          <h2>Repositories</h2>
          <p className="st-artifact-note">Find the git repositories under {current.rootPath} and register them as projects.</p>
          <div className="st-pref-save">
            {unregistered.length > 1 && <Button onClick={() => void register(unregistered)}>Register all {unregistered.length}</Button>}
            <Button onClick={() => void scan()}>Scan {current.name} for repositories</Button>
          </div>
          {candidates && candidates.length === 0 && <p>No git repositories under {current.rootPath}.</p>}
          {candidates?.map((c) => (
            <div key={c.path} className={`st-pref-line ${styles.candidate}`}>
              <strong>{c.name}</strong>
              <code>{c.path}</code>
              {c.registered ? <span className={styles.registered}>Registered</span> : <Button onClick={() => void register([c])}>Register</Button>}
            </div>
          ))}
        </div>
      )}

      {current && (
        <div className="st-pref-group">
          <h2>Delete</h2>
          <div className="st-pref-line">
            <span>
              Deleting a workspace removes its projects and items from slate; <code>{current.rootPath}</code> is untouched.
            </span>
            <ConfirmDelete label="Delete workspace" onConfirm={() => void remove()} />
          </div>
        </div>
      )}
      {failure}
    </>
  );
}
