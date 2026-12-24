import { DndContext, type DragEndEvent, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CircleDot, GripVertical, Inbox, Pin as PinIcon, PinOff } from "lucide-react";
import { useRef } from "react";
import { type Pin, pinWork } from "../pins";
import styles from "./Pins.module.css";

/** The first nine have a shortcut: `g`, then the place. */
const shortcut = (at: number) => (at < 9 ? `g ${at + 1}` : null);
const hint = (p: Pin, at: number) => [`${p.name}${p.key ? ` · ${p.key}` : ""}`, p.workspace, pinWork(p), shortcut(at)].filter(Boolean).join("\n");
const spoken = (p: Pin) => [p.name, pinWork(p)].filter(Boolean).join(", ");

interface Props {
  pins: Pin[];
  /** The open project's id. */
  current: string | null;
  onOpen: (id: string) => void;
}

function Row({ pin, at, current, onOpen, onUnpin }: { pin: Pin; at: number; current: boolean; onOpen: () => void; onUnpin: () => void }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: pin.id });
  // The mouse drags the row by any part of it; a finger, which scrolls there, and the keyboard use the handle.
  const { onKeyDown, onPointerDown } = (listeners ?? {}) as Record<string, ((e: unknown) => void) | undefined>;
  return (
    <li
      ref={setNodeRef}
      className={`${styles.row} ${current ? styles.current : ""} ${isDragging ? styles.dragging : ""}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onPointerDown={(e) => e.pointerType === "mouse" && onPointerDown?.(e)}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        className={styles.handle}
        {...attributes}
        aria-label={`Move ${pin.name}`}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => e.pointerType !== "mouse" && onPointerDown?.(e)}
      >
        <span aria-hidden="true">{at < 9 ? at + 1 : ""}</span>
        <GripVertical aria-hidden="true" />
      </button>
      <button type="button" className={styles.open} data-pin={pin.id} title={hint(pin, at)} aria-label={spoken(pin)} aria-current={current ? "true" : undefined} onClick={onOpen}>
        <span className={styles.name}>{pin.name}</span>
        <Work pin={pin} />
      </button>
      <button type="button" className={styles.unpin} aria-label={`Unpin ${pin.name}`} title="Unpin" onClick={(e) => {
        // The row goes, with the focus: it moves on to the next one's, or the last one's left.
        const row = e.currentTarget.closest("li")!;
        (row.nextElementSibling ?? row.previousElementSibling)?.querySelector<HTMLElement>("[data-pin]")?.focus();
        onUnpin();
      }}>
        <PinOff aria-hidden="true" />
      </button>
    </li>
  );
}

function Work({ pin }: { pin: Pin }) {
  return (
    <span className={styles.work}>
      {pin.inMotion > 0 && (
        <code>
          <CircleDot aria-hidden="true" />
          {pin.inMotion}
        </code>
      )}
      {pin.openIssues > 0 && (
        <code>
          <Inbox aria-hidden="true" />
          {pin.openIssues}
        </code>
      )}
    </span>
  );
}

/** The pinned projects in the sidebar, in the user's order; nothing while none is pinned. Not a <nav>: Strata styles what is in one. */
export function PinnedList({ pins, current, onOpen, onPin }: Props & { onPin: (id: string, pinned: boolean | number) => void }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  /** Whether the picked up one has been moved: it is over itself first, which would cut short that it was picked up. */
  const moved = useRef(false);
  if (pins.length === 0) return null;
  const nameOf = (id: string | number) => pins.find((p) => p.id === id)?.name ?? "";
  const placeOf = (id: string | number) => pins.findIndex((p) => p.id === id) + 1;
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) onPin(String(active.id), placeOf(over.id));
  };
  return (
    <div role="navigation" className={styles.pins} aria-label="Pinned projects">
      <h4>Pinned</h4>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
        accessibility={{
          screenReaderInstructions: { draggable: "Press Space to pick the project up, the arrow keys to move it, Space to put it down and Escape to leave it where it was." },
          announcements: {
            onDragStart: ({ active }) => {
              moved.current = false;
              return `Picked up ${nameOf(active.id)}, place ${placeOf(active.id)} of ${pins.length}.`;
            },
            onDragOver: ({ active, over }) => {
              if (!over || (!moved.current && over.id === active.id)) return undefined;
              moved.current = true;
              return `${nameOf(active.id)} is at place ${placeOf(over.id)} of ${pins.length}.`;
            },
            onDragEnd: ({ active, over }) => `${nameOf(active.id)} is at place ${placeOf((over ?? active).id)} of ${pins.length}.`,
            onDragCancel: ({ active }) => `${nameOf(active.id)} is back at place ${placeOf(active.id)}.`,
          },
        }}
      >
        <SortableContext items={pins.map((p) => p.id)} strategy={verticalListSortingStrategy}>
          <ol>
            {pins.map((p, i) => (
              <Row key={p.id} pin={p} at={i} current={p.id === current} onOpen={() => onOpen(p.id)} onUnpin={() => onPin(p.id, false)} />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
    </div>
  );
}

/** The pins beside a folded sidebar: their keys, marked when work is in motion. */
export function FoldedPins({ pins, current, onOpen }: Props) {
  if (pins.length === 0) return null;
  return (
    <div role="navigation" className={styles.folded} aria-label="Pinned projects">
      {pins.map((p, i) => (
        <button key={p.id} type="button" data-pin={p.id} title={hint(p, i)} aria-label={spoken(p)} aria-current={p.id === current ? "true" : undefined} onClick={() => onOpen(p.id)}>
          <code>{p.key ?? p.name.slice(0, 3)}</code>
          {p.inMotion + p.openIssues > 0 && <i aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

/** Pins a project or lets it go, beside its name. */
export function PinButton({ name, pinned, onPin, className = "" }: { name: string; pinned: boolean; onPin: (pinned: boolean) => void; className?: string }) {
  return (
    <button
      type="button"
      className={`${styles.toggle} ${className}`}
      aria-pressed={pinned}
      aria-label={`Pin ${name}`}
      title={pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}
      onClick={(e) => {
        e.stopPropagation();
        onPin(!pinned);
      }}
    >
      <PinIcon aria-hidden="true" />
    </button>
  );
}
