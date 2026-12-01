import { FolderInput } from "lucide-react";
import { useRef, useState } from "react";
import type { Artifact, ArtifactSummary } from "../api";
import { api } from "../api";
import { useBoard, useOverview } from "../queries";
import styles from "./MoveArtifact.module.css";
import { useDismiss } from "./Popover";

/**
 * Where an artifact belongs: another project (work begun in the personal space that is now a repository's), and the
 * item there it is about. Moving takes the project's next key; within its project only the item changes.
 */
export function MoveArtifact({ artifact, className, onMoved }: { artifact: ArtifactSummary; className: string; onMoved: (moved: Artifact) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, open, () => setOpen(false));
  const overview = useOverview();
  const [projectId, setProjectId] = useState(artifact.projectId);
  const [itemId, setItemId] = useState<string>(artifact.item?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const board = useBoard(open ? projectId : null);

  const projects = (overview.data?.workspaces ?? []).flatMap((w) =>
    w.projects.filter((p) => !p.archived || p.id === artifact.projectId).map((p) => ({ id: p.id, label: w.personal ? "Personal space" : `${p.name}${p.key ? ` (${p.key})` : ""}`, personal: w.personal === true })),
  );
  projects.sort((a, b) => Number(b.personal) - Number(a.personal) || a.label.localeCompare(b.label));
  const items = (board.data?.columns ?? []).flatMap((c) => c.items.map((i) => ({ id: i.id, label: `${i.key ? `${i.key} ` : ""}${i.title}`, done: c.kind === "done" })));
  const changed = projectId !== artifact.projectId || itemId !== (artifact.item?.id ?? "");

  const move = () => {
    setBusy(true);
    setError(null);
    api.moveArtifact(artifact.id, { projectId, itemId: itemId || null }).then(
      (moved) => {
        setBusy(false);
        setOpen(false);
        onMoved(moved);
      },
      (err: unknown) => {
        setBusy(false);
        setError(err instanceof Error ? err.message : String(err));
      },
    );
  };

  return (
    <div ref={box} className={styles.wrap}>
      <button
        type="button"
        className={className}
        aria-expanded={open}
        title="Move it to another project, or attach it to an item"
        onClick={() => {
          setProjectId(artifact.projectId);
          setItemId(artifact.item?.id ?? "");
          setError(null);
          setOpen(!open);
        }}
      >
        <FolderInput size={14} strokeWidth={1.5} aria-hidden="true" /> <span>Move</span>
      </button>
      {open && (
        <div className={styles.panel} role="dialog" aria-label="Move the artifact">
          <label className={styles.field}>
            <span>Project</span>
            <select
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                setItemId("");
              }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Item</span>
            <select value={itemId} onChange={(e) => setItemId(e.target.value)} disabled={board.isLoading}>
              <option value="">No item</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                  {i.done ? " (done)" : ""}
                </option>
              ))}
            </select>
          </label>
          {projectId !== artifact.projectId && <p className={styles.hint}>It takes that project's next key; the old key will no longer open it.</p>}
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          <div className={styles.buttons}>
            <button type="button" className="btn btn-link" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" disabled={!changed || busy} onClick={move}>
              {projectId !== artifact.projectId ? "Move" : "Attach"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
