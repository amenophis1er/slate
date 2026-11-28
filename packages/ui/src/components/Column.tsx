import { useDroppable } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import type { BoardColumn } from "../api";
import { Card } from "./Card";
import styles from "./Column.module.css";
import { KindDot } from "./Progress";

interface Props {
  column: BoardColumn;
  collapsed: boolean;
  onToggle?: () => void;
  activeId: string | null;
  /** Where the dragged card would land, as an index among this column's other cards. */
  dropIndex: number | null;
  selectedId: string | null;
  onOpen: (id: string) => void;
  children?: ReactNode;
}

// Cards stay put while dragging; the drop line shows where the card will land.
const noShift = () => null;

export function Column({ column, collapsed, onToggle, activeId, dropIndex, selectedId, onOpen, children }: Props) {
  const { setNodeRef, isOver } = useDroppable({ id: `column:${column.key}`, data: { column: column.key } });
  const label = (
    <>
      <KindDot kind={column.kind} />
      <span className={styles.label}>{column.label}</span>
    </>
  );
  const count = <span className={styles.count}>{column.count}</span>;

  if (collapsed) {
    return (
      <section ref={setNodeRef} data-column={column.key} className={`${styles.column} ${styles.collapsed}`}>
        <button type="button" className={styles.header} onClick={onToggle} aria-expanded={false} aria-label={`Expand ${column.label}`}>
          {label}
          {count}
          <ChevronRight size={14} strokeWidth={1.5} className={styles.chevron} />
        </button>
        {isOver && dropIndex !== null && <div className={styles.drop} />}
      </section>
    );
  }

  let n = 0;
  const others = column.items.filter((i) => i.id !== activeId).length;
  return (
    <section ref={setNodeRef} data-column={column.key} className={styles.column} aria-label={column.label}>
      <header className={styles.header}>
        {label}
        {count}
        {onToggle && (
          <button type="button" className={`btn btn-ghost ${styles.toggle}`} onClick={onToggle} aria-label={`Collapse ${column.label}`}>
            <ChevronDown size={14} strokeWidth={1.5} />
          </button>
        )}
      </header>
      {children}
      {column.items.length > 0 && (
        <SortableContext id={column.key} items={column.items.map((i) => i.id)} strategy={noShift}>
          <div className={styles.cards}>
            {column.items.map((item) => {
              const lineHere = item.id !== activeId && dropIndex === n;
              if (item.id !== activeId) n++;
              return (
                <Fragment key={item.id}>
                  {lineHere && <div className={styles.drop} />}
                  <Card item={item} column={column.key} selected={item.id === selectedId} onOpen={onOpen} />
                </Fragment>
              );
            })}
            {dropIndex !== null && dropIndex >= others && <div className={styles.drop} />}
          </div>
        </SortableContext>
      )}
      {column.items.length === 0 && dropIndex !== null && <div className={styles.drop} />}
    </section>
  );
}
