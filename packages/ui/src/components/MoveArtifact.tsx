import { useRef, useState } from "react";
import type { Artifact, ArtifactSummary } from "../api";
import { api } from "../api";
import { useBoard, useOverview } from "../queries";
import styles from "./MoveArtifact.module.css";
import { useDismiss } from "./Popover";

/**
 * Where an artifact belongs: another project (work begun in the personal space that is now a repository's), and the
 * item there it is about. Moving takes the project's next key; within its project only the item changes. A panel under
 * its opener (the artifact bar's menu), shown while mounted.
 */
export function MoveArtifact({ artifact, onClose, onMoved }: { artifact: ArtifactSummary; onClose: () => void; onMoved: (moved: Artifact) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, true, onClose);
  const overview = useOverview();
  const [projectId, setProjectId] = useState(artifact.projectId);
  const [itemId, setItemId] = useState<string>(artifact.item?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const board = useBoard(projectId);

  const projects = (overview.data?.workspaces ?? []).flatMap((w) =>
    w.projects
      .filter((p) => !p.archived || p.id === artifact.projectId)
      .map((p) => ({
        id: p.id,
        label: w.personal ? "Personal space" : `${p.name}${p.key ? ` (${p.key})` : ""}`,
        personal: w.personal === true,
      })),
  );
  projects.sort((a, b) => Number(b.personal) - Number(a.personal) || a.label.localeCompare(b.label));
  const items = (board.data?.columns ?? []).flatMap((c) =>
    c.items.map((i) => ({
      id: i.id,
      label: `${i.key ? `${i.key} ` : ""}${i.title}`,
      done: c.kind === "done",
    })),
  );
  const changed = projectId !== artifact.projectId || itemId !== (artifact.item?.id ?? "");

  const move = () => {
    setBusy(true);
    setError(null);
    api.moveArtifact(artifact.id, { projectId, itemId: itemId || null }).then(
      (moved) => {
        setBusy(false);
        onClose();
        onMoved(moved);
      },
      (err: unknown) => {
        setBusy(false);
        setError(err instanceof Error ? err.message : String(err));
      },
    );
  };

  return (
    <div ref={box} className={styles.panel} role="dialog" aria-label="Move the artifact">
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
      {projectId !== artifact.projectId && <p className={styles.hint}>It takes that project's next key; the old one still opens it.</p>}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.buttons}>
        <button type="button" className="btn btn-link" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" disabled={!changed || busy} onClick={move}>
          {projectId !== artifact.projectId ? "Move" : "Attach"}
        </button>
      </div>
    </div>
  );
}
