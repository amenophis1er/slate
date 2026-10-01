import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, api } from "../api";
import styles from "./Settings.module.css";

interface Props {
  onCreated: (id: string) => void;
  /** Hides the "New workspace" label where the caller already titles the form. */
  bare?: boolean;
}

/** Name and root directory inputs that create a workspace. */
export function NewWorkspaceForm({ onCreated, bare = false }: Props) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [rootPath, setRootPath] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    setError(null);
    try {
      const ws = await api.createWorkspace({ name: name.trim(), rootPath: rootPath.trim() });
      setName("");
      setRootPath("");
      await qc.invalidateQueries({ predicate: (q) => ["workspaces", "projects", "board"].includes(String(q.queryKey[0])) });
      onCreated(ws.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  };

  return (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      {!bare && <div className="label">New workspace</div>}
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
      {error && <p className={styles.error}>{error}</p>}
    </form>
  );
}
