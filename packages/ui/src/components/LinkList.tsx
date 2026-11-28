import { Link2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, type Item, type ItemDetail, type LinkedItem } from "../api";
import { LinkPicker } from "./LinkPicker";
import styles from "./LinkList.module.css";

export type LinkSection = "blockedBy" | "blocks" | "relates";

const SECTIONS: { key: LinkSection; label: string; add: string }[] = [
  { key: "blockedBy", label: "Blocked by", add: "+ blocker" },
  { key: "blocks", label: "Blocks", add: "+ link" },
  { key: "relates", label: "Related", add: "+ related" },
];

interface Props {
  item: ItemDetail;
  workspaceId: string;
  statusLabel: (key: string, projectId: string) => string;
  projectName: (id: string) => string;
  /** Bumped by the b shortcut to open the blocker picker. */
  blockerRequest: number;
  /** Bumped to open a section's picker; a section with no links shows only while picking. */
  request: { section: LinkSection; n: number } | null;
  onOpen: (id: string) => void;
  onAdd: (section: LinkSection, other: Item) => Promise<unknown>;
  onRemove: (section: LinkSection, other: LinkedItem) => void;
}

export function LinkList({ item, workspaceId, statusLabel, projectName, blockerRequest, request, onOpen, onAdd, onRemove }: Props) {
  const [picking, setPicking] = useState<LinkSection | null>(null);
  const [error, setError] = useState<{ section: LinkSection; message: string } | null>(null);
  useEffect(() => {
    if (blockerRequest > 0) setPicking("blockedBy");
  }, [blockerRequest]);
  useEffect(() => {
    if (request) setPicking(request.section);
  }, [request]);

  const linked = new Set([item.id, ...item.links.blockedBy.map((l) => l.id), ...item.links.blocks.map((l) => l.id), ...item.links.relates.map((l) => l.id)]);

  const pick = async (section: LinkSection, other: Item) => {
    try {
      await onAdd(section, other);
      setPicking(null);
      setError(null);
    } catch (err) {
      const message = err instanceof ApiError && err.code === "link_cycle" ? "That would create a blocking cycle." : String((err as Error).message);
      setError({ section, message });
    }
  };

  return (
    <>
      {SECTIONS.filter(({ key }) => item.links[key].length > 0 || picking === key || error?.section === key).map(({ key, label, add }) => (
        <section key={key} className={styles.section}>
          <div className="label">{label}</div>
          <div className={styles.list}>
            {item.links[key].map((other) => (
              <div key={other.id} className={styles.row}>
                <button type="button" className={styles.link} onClick={() => onOpen(other.id)}>
                  {key === "relates" ? <Link2 size={14} strokeWidth={1.5} className={styles.icon} /> : <span className={other.done ? styles.solid : styles.dash} />}
                  <span className={`${styles.title} ${other.done ? styles.done : ""}`}>{other.title}</span>
                  <span className={styles.status}>{statusLabel(other.status, other.projectId)}</span>
                  {other.projectId !== item.projectId && <span className={`mono ${styles.project}`}>{projectName(other.projectId)}</span>}
                </button>
                <button type="button" className={styles.remove} aria-label={`Remove link to ${other.title}`} onClick={() => onRemove(key, other)}>
                  <X size={14} strokeWidth={1.5} />
                </button>
              </div>
            ))}
            {picking === key ? (
              <LinkPicker workspaceId={workspaceId} exclude={linked} projectName={projectName} onPick={(o) => void pick(key, o)} onClose={() => setPicking(null)} />
            ) : (
              <button type="button" className="add" onClick={() => setPicking(key)}>
                {add}
              </button>
            )}
            {error?.section === key && <div className={styles.error}>{error.message}</div>}
          </div>
        </section>
      ))}
    </>
  );
}
