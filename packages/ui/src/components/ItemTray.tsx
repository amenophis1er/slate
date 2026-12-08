import { X } from "lucide-react";
import { useEffect } from "react";
import { ApiError } from "../api";
import { useItem, useProject } from "../queries";
import styles from "./ItemTray.module.css";
import { KindDot } from "./Progress";

/**
 * Items minimised from their sheet, as chips along the bottom of the window, like drafts in a mail app: a click opens
 * one again where it was, × lets it go. Each chip follows its item live (an agent moving or finishing it).
 */
export function ItemTray({ ids, onOpen, onRemove }: { ids: string[]; onOpen: (id: string, projectId: string) => void; onRemove: (id: string) => void }) {
  if (ids.length === 0) return null;
  return (
    <nav className={styles.tray} aria-label="Minimised items">
      {ids.map((id) => (
        <Chip key={id} id={id} onOpen={onOpen} onRemove={onRemove} />
      ))}
    </nav>
  );
}

function Chip({ id, onOpen, onRemove }: { id: string; onOpen: (id: string, projectId: string) => void; onRemove: (id: string) => void }) {
  const item = useItem(id);
  const statuses = useProject(item.data?.projectId ?? null).data?.statuses;
  // An item deleted meanwhile leaves the tray by itself.
  const gone = item.error instanceof ApiError && item.error.status === 404;
  useEffect(() => {
    if (gone) onRemove(id);
  }, [gone, id, onRemove]);
  if (!item.data) return null;
  const { key, title, projectId, status } = item.data;
  const kind = statuses?.find((s) => s.key === status)?.kind;
  return (
    <div className={styles.chip} data-item={id}>
      <button type="button" className={styles.open} aria-label={`Open ${key ? `${key} ` : ""}${title}`} title={`Open ${key ? `${key} ` : ""}${title}`} onClick={() => onOpen(id, projectId)}>
        {kind && <KindDot kind={kind} />}
        {key && <span className={`mono-sm ${styles.key}`}>{key}</span>}
        <span className={styles.title}>{title}</span>
      </button>
      <button type="button" className={styles.close} aria-label={`Close ${key ?? title}`} title="Close" onClick={() => onRemove(id)}>
        <X size={13} strokeWidth={1.75} />
      </button>
    </div>
  );
}
