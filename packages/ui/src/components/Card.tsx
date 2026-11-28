import { useSortable } from "@dnd-kit/sortable";
import { Lock, Paperclip, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import type { ItemSummary } from "../api";
import styles from "./Card.module.css";
import { PriorityGlyph } from "./PriorityGlyph";
import { CommitMark, useCommitSummary } from "./Commits";
import { ItemKey } from "./ItemKey";
import { MilestoneChip } from "./Progress";

interface CardViewProps {
  item: ItemSummary;
  selected?: boolean;
  dragging?: boolean;
}

export function CardView({ item, selected = false, dragging = false }: CardViewProps) {
  const commits = useCommitSummary(item.id);
  const hasMeta = !!item.claim || !!item.key || !!item.milestone || item.priority >= 2 || item.tags.length > 0 || item.blocked || item.refCount > 0 || !!commits;
  return (
    <div className={`${styles.card} ${item.blocked ? styles.blocked : ""} ${dragging ? styles.dragging : ""}`} aria-selected={selected}>
      <div className={styles.title}>{item.title}</div>
      {hasMeta && (
        <div className={styles.meta}>
          <ItemKey value={item.key} />
          {item.milestone && (
            <span className={styles.chip}>
              <MilestoneChip name={item.milestone} />
            </span>
          )}
          <PriorityGlyph priority={item.priority} />
          <span className={styles.tags}>{item.tags.join(" · ")}</span>
          <CommitMark summary={commits} />
          {item.claim && (
            <span className={styles.claim} title={`Claimed by ${item.claim.by} until ${new Date(item.claim.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}>
              <UserRound size={13} strokeWidth={1.75} aria-hidden="true" />
              {item.claim.by.split(/[\\/]/).filter(Boolean).at(-1) ?? item.claim.by}
            </span>
          )}
          {item.blocked ? (
            <span className={`${styles.count} ${styles.lock}`} aria-label="Blocked">
              <Lock size={13} strokeWidth={1.5} />
              {item.blockedBy.length}
            </span>
          ) : (
            item.refCount > 0 && (
              <span className={styles.count} aria-label={`${item.refCount} refs`}>
                <Paperclip size={13} strokeWidth={1.5} />
                {item.refCount}
              </span>
            )
          )}
        </div>
      )}
    </div>
  );
}

interface CardProps {
  item: ItemSummary;
  column: string;
  selected: boolean;
  onOpen: (id: string) => void;
}

export function Card({ item, column, selected, onOpen }: CardProps) {
  const { setNodeRef, attributes, listeners, isDragging } = useSortable({ id: item.id, data: { column } });
  const [hover, setHover] = useState(false);
  const [tip, setTip] = useState(false);
  useEffect(() => {
    if (!hover || !item.blocked) return setTip(false);
    const t = setTimeout(() => setTip(true), 350);
    return () => clearTimeout(t);
  }, [hover, item.blocked]);

  return (
    <div
      ref={setNodeRef}
      data-card-id={item.id}
      className={`${styles.slot} ${isDragging ? styles.origin : ""}`}
      {...attributes}
      {...listeners}
      aria-roledescription="card"
      aria-label={item.title}
      onClick={() => onOpen(item.id)}
      onKeyDown={(e) => {
        listeners?.onKeyDown?.(e);
        if (!e.defaultPrevented && e.key === "Enter") onOpen(item.id);
      }}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <CardView item={item} selected={selected} />
      {tip && !isDragging && item.blockedBy.length > 0 && (
        <div className={styles.tip} role="tooltip">
          Blocked by {item.blockedBy.map((b) => b.title).join(", ")}
        </div>
      )}
    </div>
  );
}
