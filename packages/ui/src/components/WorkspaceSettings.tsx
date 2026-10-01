import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, type ScanCandidate, type WorkspaceWithCounts, api } from "../api";
import { ConfirmDelete } from "./ConfirmDelete";
import { LineField } from "./LineField";
import styles from "./Settings.module.css";

interface Props {
  workspaces: WorkspaceWithCounts[];
  currentId: string | null;
  onSelect: (id: string) => void;
}

/** Create workspaces, scan the current one for git repositories and register them as projects. */
export function WorkspaceSettings({ workspaces, currentId, onSelect }: Props) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [rootPath, setRootPath] = useState("");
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
  const refresh = () => qc.invalidateQueries({ predicate: (q) => ["workspaces", "projects", "board"].includes(String(q.queryKey[0])) });

  const create = async () => {
    const ws = await run(() => api.createWorkspace({ name: name.trim(), rootPath: rootPath.trim() }));
    if (!ws) return;
    setName("");
    setRootPath("");
    await refresh();
    onSelect(ws.id);
  };
  const rename = async (newName: string) => {
    if (current && (await run(() => api.updateWorkspace(current.id, { name: newName })))) await refresh();
  };
  const remove = async () => {
    if (!current || !(await run(() => api.deleteWorkspace(current.id)))) return;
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
  return (
    <div className={styles.stack}>
      <div className={styles.rows}>
        {workspaces.map((w) => (
          <button key={w.id} type="button" className={styles.wsRow} aria-current={w.id === currentId} onClick={() => onSelect(w.id)}>
            <span className={styles.wsName}>{w.name}</span>
            <span className={`mono ${styles.path}`}>{w.rootPath}</span>
            <span className={`mono ${styles.dim}`}>
              {w.projectCount} {w.projectCount === 1 ? "project" : "projects"}
            </span>
          </button>
        ))}
      </div>

      {current && (
        <div className={styles.stack}>
          <div className={styles.form}>
            <div className="label">Workspace name</div>
            <LineField key={current.id} value={current.name} label="Workspace name" onSave={(n) => void rename(n)} />
          </div>
          <div className={styles.form}>
            <div className={styles.inline}>
              <ConfirmDelete label="Delete workspace" onConfirm={() => void remove()} />
            </div>
            <p className="caption">
              Deleting a workspace removes its projects and items from roadboard; <span className="mono">{current.rootPath}</span> is untouched.
            </p>
          </div>
          <div className={styles.inline}>
            <button type="button" className="btn" onClick={() => void scan()}>
              Scan {current.name} for repositories
            </button>
            {unregistered.length > 1 && (
              <button type="button" className="btn" onClick={() => void register(unregistered)}>
                Register all {unregistered.length}
              </button>
            )}
          </div>
          {candidates && candidates.length === 0 && <p className="caption">No git repositories under {current.rootPath}.</p>}
          {candidates && candidates.length > 0 && (
            <div className={styles.rows}>
              {candidates.map((c) => (
                <div key={c.path} className={styles.candidate}>
                  <span className={styles.wsName}>{c.name}</span>
                  <span className={`mono ${styles.path}`}>{c.path}</span>
                  {c.registered ? (
                    <span className={`caption ${styles.registered}`}>Registered</span>
                  ) : (
                    <button type="button" className="btn" onClick={() => void register([c])}>
                      Register
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <div className="label">New workspace</div>
        <div className={styles.inline}>
          <input className={`input ${styles.nameInput}`} aria-label="Workspace name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <input
            className={`input mono ${styles.pathInput}`}
            aria-label="Root directory"
            placeholder="~/Projects/personal"
            value={rootPath}
            onChange={(e) => setRootPath(e.target.value)}
          />
          <button type="submit" className="btn" disabled={!name.trim() || !rootPath.trim()}>
            Create workspace
          </button>
        </div>
      </form>
      {error && <p className={styles.error}>{error}</p>}
    </div>
  );
}
