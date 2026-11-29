import { Boxes } from "lucide-react";
import type { ItemDetail, ItemTouchedComponent } from "../api";
import { useItemComponents } from "../queries";
import { itemStamp, plural, touchKey } from "../touch";
import { useCommitSummary } from "./Commits";
import styles from "./ComponentList.module.css";

function hoverText(c: ItemTouchedComponent): string {
  const more = c.files - c.paths.length;
  return [`${plural(c.commits, "commit")}, ${plural(c.files, "file")}`, ...c.paths, ...(more > 0 ? [`and ${more} more`] : [])].join("\n");
}

/**
 * The drawer's Components field: the parts of the architecture model the item's commits changed, each
 * with its file count. Nothing when the item has no commits or the project has no model. A row opens
 * the touch map at that component when `onOpen` is given.
 */
export function ComponentList({ item, onOpen }: { item: ItemDetail; onOpen: ((component: string) => void) | undefined }) {
  const summary = useCommitSummary(item.id);
  const touch = useItemComponents(item.projectId, item.id, itemStamp(summary)).data;
  if (!touch || touch.model === null || touch.commits === 0 || touch.components.length === 0) return null;
  return (
    <section className={styles.section} aria-label="Components">
      <div className="label">Components</div>
      <ul className={styles.list}>
        {touch.components.map((c) => {
          const key = touchKey(c);
          const body = (
            <>
              <Boxes size={14} strokeWidth={1.5} className={styles.icon} aria-hidden="true" />
              <span className={`${styles.name} ${c.kind === "package" ? "mono" : ""} ${c.kind === "other" ? styles.other : ""}`}>{c.label}</span>
              <span className={`mono-sm ${styles.count}`}>{plural(c.files, "file")}</span>
            </>
          );
          return (
            <li key={key} data-component={key} title={hoverText(c)}>
              {onOpen ? (
                <button type="button" className={styles.row} onClick={() => onOpen(key)} aria-label={`${c.label}: ${plural(c.files, "file")}. Show in Architecture`}>
                  {body}
                </button>
              ) : (
                <span className={styles.row}>{body}</span>
              )}
            </li>
          );
        })}
      </ul>
      {touch.truncated && <p className="caption">Some commits changed more files than are read; counts are partial.</p>}
    </section>
  );
}
