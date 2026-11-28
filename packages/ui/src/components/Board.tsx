import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { type Board as BoardData, type BoardColumn, type ItemDetail, api } from "../api";
import { placementAt } from "../board";
import { useFlip } from "../flip";
import { useKeys } from "../keys";
import { keys, useMoveItem } from "../queries";
import styles from "./Board.module.css";
import { CardView } from "./Card";
import { Column } from "./Column";
import { NewItem } from "./NewItem";

interface Props {
  board: BoardData;
  selectedId: string | null;
  /** The command palette asked for the new item input. */
  createPending?: boolean;
  onCreateStarted?: () => void;
  onSelect: (id: string) => void;
  onOpen: (id: string, options?: { blocker?: boolean }) => void;
}

interface Drop {
  column: string;
  index: number;
}

// Prefer whatever is under the pointer (cards before columns); fall back to the nearest column.
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  if (hits.length > 0) return [...hits].sort((a, b) => Number(String(a.id).startsWith("column:")) - Number(String(b.id).startsWith("column:")));
  return closestCorners(args);
};

export function Board({ board, selectedId, createPending = false, onCreateStarted, onSelect, onOpen }: Props) {
  const [doneOpen, setDoneOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const move = useMoveItem();
  const create = useMutation({
    mutationFn: api.createItem,
    onSettled: () => qc.invalidateQueries({ queryKey: keys.board(board.project.id) }),
  });
  useFlip(root, board);

  const projectId = board.project.id;
  const collapsed = (col: BoardColumn) => col.kind === "done" && !doneOpen;
  const cards = board.columns.filter((c) => !collapsed(c)).flatMap((c) => c.items);
  const defaultColumn = board.columns.find((c) => c.isDefault) ?? board.columns[0];
  const active = activeId ? board.columns.flatMap((c) => c.items).find((i) => i.id === activeId) : undefined;
  const empty = board.columns.every((c) => c.count === 0);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (!createPending) return;
    setCreating(true);
    onCreateStarted?.();
  }, [createPending, onCreateStarted]);

  useEffect(() => {
    if (!selectedId) return;
    root.current?.querySelector(`[data-card-id="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selectedId]);

  function moveTo(id: string, status: string, index: number | "bottom") {
    const column = board.columns.find((c) => c.key === status);
    const card = cards.find((c) => c.id === id) ?? board.columns.flatMap((c) => c.items).find((c) => c.id === id);
    if (!column || !card) return;
    const others = column.items.map((i) => i.id).filter((i) => i !== id);
    if (card.status === status) {
      const current = column.items.findIndex((i) => i.id === id);
      if (index === "bottom" ? current === column.items.length - 1 : current === index) return;
    }
    const placement = index === "bottom" ? { position: "bottom" as const } : placementAt(others, index);
    move.mutate({ id, projectId, status, ...placement });
  }

  function target(e: DragMoveEvent): Drop | null {
    const key = e.over?.data.current?.column as string | undefined;
    const column = board.columns.find((c) => c.key === key);
    const rect = e.active.rect.current.translated;
    if (!column || !rect) return null;
    if (collapsed(column)) return { column: column.key, index: column.items.length };
    const y = rect.top + rect.height / 2;
    const others = [...(root.current?.querySelectorAll<HTMLElement>(`[data-column="${column.key}"] [data-card-id]`) ?? [])].filter(
      (el) => el.dataset.cardId !== e.active.id,
    );
    const index = others.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return { column: column.key, index: index < 0 ? others.length : index };
  }

  function onDragMove(e: DragMoveEvent) {
    const next = target(e);
    setDrop((prev) => (prev?.column === next?.column && prev?.index === next?.index ? prev : next));
  }

  function onDragEnd(e: DragEndEvent) {
    const landing = target(e);
    setActiveId(null);
    setDrop(null);
    if (!landing) return;
    const column = board.columns.find((c) => c.key === landing.column)!;
    moveTo(String(e.active.id), landing.column, collapsed(column) ? "bottom" : landing.index);
  }

  useKeys((e) => {
    const index = cards.findIndex((c) => c.id === selectedId);
    const selected = cards[index];
    if (e.key === "n") setCreating(true);
    else if (e.key === "j") {
      const next = cards[Math.min(index + 1, cards.length - 1)];
      if (next) onSelect(next.id);
    } else if (e.key === "k") {
      const prev = cards[Math.max(index - 1, 0)];
      if (prev) onSelect(prev.id);
    } else if (e.key === "e" && selected) onOpen(selected.id);
    else if (e.key === "b" && selected) onOpen(selected.id, { blocker: true });
    else if (/^[1-9]$/.test(e.key) && selected) {
      const column = board.columns[Number(e.key) - 1];
      if (!column) return false;
      if (column.key !== selected.status) moveTo(selected.id, column.key, "bottom");
    } else return false;
  }, !activeId);

  const overlayBlockers = active?.blocked
    ? qc.getQueryData<ItemDetail>(keys.item(active.id))?.links.blockedBy.filter((b) => !b.done).length
    : undefined;

  return (
    <>
      {empty && !creating && <p className={`caption ${styles.empty}`}>No items. Press n.</p>}
      {(!empty || creating) && (
        <DndContext
          sensors={sensors}
          collisionDetection={collision}
          onDragStart={(e) => setActiveId(String(e.active.id))}
          onDragMove={onDragMove}
          onDragEnd={onDragEnd}
          onDragCancel={() => {
            setActiveId(null);
            setDrop(null);
          }}
        >
          <div ref={root} className={styles.board}>
            {board.columns.map((column) => (
              <Column
                key={column.key}
                column={column}
                collapsed={collapsed(column)}
                {...(column.kind === "done" ? { onToggle: () => setDoneOpen(!doneOpen) } : {})}
                activeId={activeId}
                dropIndex={drop?.column === column.key ? drop.index : null}
                selectedId={selectedId}
                onOpen={onOpen}
              >
                {creating && column.key === defaultColumn?.key && (
                  <NewItem
                    onCreate={(title) => create.mutate({ projectId, title, status: column.key, position: "top" })}
                    onClose={() => setCreating(false)}
                  />
                )}
              </Column>
            ))}
          </div>
          <DragOverlay dropAnimation={null}>{active && <CardView item={active} blockers={overlayBlockers} dragging />}</DragOverlay>
        </DndContext>
      )}
    </>
  );
}

/** The board's keys, in a bar under the board (never over the cards). Hidden on narrow screens. */
export function BoardKeys({ columns }: { columns: number }) {
  const keys: [string[], string][] = [
    [["n"], "new item"],
    [["/"], "search"],
    [["j", "k"], "move between cards"],
    [["e"], "open"],
    [["1", String(Math.min(columns, 9))], "move to column"],
    [["b"], "add blocker"],
    [[/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K"], "commands"],
  ];
  return (
    <div className={styles.keys} aria-label="Keyboard shortcuts">
      {keys.map(([k, label]) => (
        <span key={label}>
          {k.map((key, i) => (
            <span key={key}>
              {i > 0 && (label === "move to column" ? "–" : " ")}
              <kbd>{key}</kbd>
            </span>
          ))}{" "}
          {label}
        </span>
      ))}
    </div>
  );
}
