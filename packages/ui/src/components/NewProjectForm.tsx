import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ApiError, api } from "../api";
import { useUnsaved } from "../settled";
import { Button } from "../vendor/strata";
import styles from "./NewWorkspaceForm.module.css";

/** Creates a project in the workspace from a name; the repository's folder may be left out, or set later. */
export function NewProjectForm({ workspaceId, onCreated, focus, onFocused }: { workspaceId: string; onCreated: (id: string) => void; focus: boolean; onFocused: () => void }) {
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focus) return;
    first.current?.focus();
    onFocused();
  }, [focus, onFocused]);
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  useUnsaved(name.trim() !== "" || path.trim() !== "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const project = await api.createProject({ workspaceId, name: name.trim(), ...(path.trim() ? { path: path.trim() } : {}) });
      setName("");
      setPath("");
      await qc.invalidateQueries({ predicate: (q) => ["workspaces", "projects", "overview"].includes(String(q.queryKey[0])) });
      onCreated(project.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className={styles.form}
      aria-label="New project"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <div className={styles.inline}>
        <input ref={first} className={styles.name} aria-label="Project name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <input className={styles.path} aria-label="Repository folder (optional)" placeholder="No repository" value={path} onChange={(e) => setPath(e.target.value)} />
        <Button type="submit" tone="primary" disabled={!name.trim() || busy}>
          Create project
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
