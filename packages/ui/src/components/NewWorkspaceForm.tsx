import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, api } from "../api";
import { useUnsaved } from "../settled";
import { Button } from "../vendor/strata";
import styles from "./NewWorkspaceForm.module.css";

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
  useUnsaved(name.trim() !== "" || rootPath.trim() !== "");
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
      {!bare && <div className={styles.label}>New workspace</div>}
      <div className={styles.inline}>
        <input className={styles.name} aria-label="Workspace name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <input
          className={styles.path}
          aria-label="Root directory"
          placeholder="~/Projects/personal"
          value={rootPath}
          onChange={(e) => setRootPath(e.target.value)}
        />
        <Button type="submit" tone="primary" disabled={!name.trim() || !rootPath.trim()}>
          Create workspace
        </Button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
