import { useDroppable } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { CheckCircle2, CircleDashed, CircleDot, Clock3, type LucideIcon } from "lucide-react";
import { Fragment, type ReactNode, useCallback } from "react";
import type { BoardColumn, StatusKind } from "../api";
import { KanbanLane } from "../vendor/strata";
import { Card } from "./Card";
import styles from "./Column.module.css";

/** Strata's lane look by status kind: the stage picks the icon colour (2 and 4 in the accent), the icon the kind. */
export const KIND_LANE: Record<StatusKind, { stage: number; Icon: LucideIcon }> = {
  backlog: { stage: 0, Icon: CircleDashed },
  active: { stage: 2, Icon: CircleDot },
  review: { stage: 3, Icon: Clock3 },
  done: { stage: 4, Icon: CheckCircle2 },
};

interface Props {
  /** The column with only the items on show. */
  column: BoardColumn;
  activeId: string | null;
  /** Where the dragged card would land, as an index among this lane's other cards. */
  dropIndex: number | null;
  selectedId: string | null;
  verbose: boolean;
  waitingOn: (id: string) => string | undefined;
  onOpen: (id: string) => void;
  onAdd: () => void;
  /** The new item input, when this lane is where it goes. */
  children?: ReactNode;
}

// Cards stay put while dragging; the drop line shows where the card will land.
const noShift = () => null;

/** One workflow column as a Strata KanbanLane (a group in List, a column in Kanban) that takes dropped cards. */
export function Column({ column, activeId, dropIndex, selectedId, verbose, waitingOn, onOpen, onAdd, children }: Props) {
  const { setNodeRef } = useDroppable({ id: `column:${column.key}`, data: { column: column.key } });
  // KanbanLane takes no ref: the droppable is the lane, reached from a marker inside it.
  const marker = useCallback((el: HTMLSpanElement | null) => setNodeRef(el?.parentElement ?? null), [setNodeRef]);
  const { stage, Icon } = KIND_LANE[column.kind];

  let n = 0;
  const others = column.items.filter((i) => i.id !== activeId).length;
  return (
    <KanbanLane
      stage={stage}
      label={column.label}
      icon={<Icon aria-hidden="true" />}
      count={column.count}
      onAdd={onAdd}
      data-column={column.key}
      role="group"
      aria-label={column.label}
      className={styles.lane}
    >
      <span ref={marker} hidden />
      {children}
      <SortableContext id={column.key} items={column.items.map((i) => i.id)} strategy={noShift}>
        {column.items.map((item) => {
          const lineHere = item.id !== activeId && dropIndex === n;
          if (item.id !== activeId) n++;
          return (
            <Fragment key={item.id}>
              {lineHere && <div className={styles.drop} />}
              <Card item={item} column={column.key} selected={item.id === selectedId} waitingOn={waitingOn(item.id)} verbose={verbose} finished={column.kind === "done"} onOpen={onOpen} />
            </Fragment>
          );
        })}
      </SortableContext>
      {dropIndex !== null && dropIndex >= others && <div className={styles.drop} />}
    </KanbanLane>
  );
}
