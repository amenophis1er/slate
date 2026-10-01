import { DndContext, type DragEndEvent, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, X } from "lucide-react";
import { useState } from "react";
import { ApiError, type Status, type StatusInput, type StatusKind } from "../api";
import { InlineSelect } from "./InlineSelect";
import { RemapDialog, type Stranded } from "./RemapDialog";
import styles from "./StatusesEditor.module.css";

const KINDS: StatusKind[] = ["backlog", "active", "review", "done"];

interface Row {
  uid: string;
  key: string;
  label: string;
  kind: StatusKind;
  isDefault: boolean;
  isNew: boolean;
}

const slug = (label: string) =>
  label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 64);

let uids = 0;
const toRows = (statuses: Status[]): Row[] => statuses.map((s) => ({ uid: `s${uids++}`, ...s, isNew: false }));

interface Props {
  statuses: Status[];
  onSave: (statuses: StatusInput[], remap?: Record<string, string>) => Promise<unknown>;
}

function SortableRow({ row, onChange, onRemove, canRemove }: { row: Row; onChange: (r: Row) => void; onRemove: () => void; canRemove: boolean }) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: row.uid });
  return (
    <div
      ref={setNodeRef}
      className={`${styles.row} ${isDragging ? styles.dragging : ""}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <button type="button" className={styles.handle} aria-label={`Reorder ${row.label || "status"}`} {...attributes} {...listeners}>
        <GripVertical size={16} strokeWidth={1.5} />
      </button>
      <input
        className={`input ${styles.labelInput}`}
        aria-label="Label"
        placeholder="Label"
        value={row.label}
        onChange={(e) => onChange({ ...row, label: e.target.value, key: row.isNew ? slug(e.target.value) : row.key })}
      />
      {row.isNew ? (
        <input
          className={`input mono ${styles.keyInput}`}
          aria-label="Key"
          placeholder="key"
          value={row.key}
          onChange={(e) => onChange({ ...row, key: e.target.value })}
        />
      ) : (
        <span className={`mono ${styles.key}`}>{row.key}</span>
      )}
      <span className={styles.kind}>
        <InlineSelect label="Kind" value={row.kind} options={KINDS.map((k) => ({ value: k, label: k }))} onChange={(kind) => onChange({ ...row, kind })} />
      </span>
      <label className={styles.default}>
        <input type="radio" name="default-status" checked={row.isDefault} onChange={() => onChange({ ...row, isDefault: true })} />
        Default
      </label>
      <button type="button" className={`btn btn-ghost ${styles.remove}`} aria-label={`Remove ${row.label}`} disabled={!canRemove} onClick={onRemove}>
        <X size={14} strokeWidth={1.5} />
      </button>
    </div>
  );
}

/** Reorder, relabel, re-kind, add and remove statuses; removing a key in use asks where its items go. */
export function StatusesEditor({ statuses, onSave }: Props) {
  const [rows, setRows] = useState(() => toRows(statuses));
  const [stranded, setStranded] = useState<Stranded[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const original = JSON.stringify(statuses.map(({ key, label, kind, isDefault }) => ({ key, label, kind, isDefault })));
  const current = JSON.stringify(rows.map(({ key, label, kind, isDefault }) => ({ key, label, kind, isDefault })));
  const keysValid = rows.every((r) => /^[a-z][a-z0-9_-]*$/.test(r.key) && r.label.trim()) && new Set(rows.map((r) => r.key)).size === rows.length;

  const update = (uid: string, next: Row) =>
    setRows(rows.map((r) => (r.uid === uid ? next : next.isDefault && r.isDefault ? { ...r, isDefault: false } : r)));
  const remove = (uid: string) => {
    const left = rows.filter((r) => r.uid !== uid);
    if (!left.some((r) => r.isDefault) && left[0]) left[0] = { ...left[0], isDefault: true };
    setRows(left);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setRows(arrayMove(rows, rows.findIndex((r) => r.uid === active.id), rows.findIndex((r) => r.uid === over.id)));
  };

  const save = async (remap?: Record<string, string>) => {
    setSaving(true);
    setError(null);
    try {
      await onSave(
        rows.map(({ key, label, kind, isDefault }, position) => ({ key, label: label.trim(), kind, isDefault, position })),
        remap,
      );
      setStranded(null);
    } catch (err) {
      if (err instanceof ApiError && err.code === "status_in_use") {
        const data = err.data as { stranded: { key: string; count: number }[] };
        setStranded(data.stranded.map((s) => ({ ...s, label: statuses.find((st) => st.key === s.key)?.label ?? s.key })));
      } else setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={styles.editor}>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={rows.map((r) => r.uid)} strategy={verticalListSortingStrategy}>
          <div className={styles.rows}>
            {rows.map((row) => (
              <SortableRow key={row.uid} row={row} canRemove={rows.length > 1} onChange={(r) => update(row.uid, r)} onRemove={() => remove(row.uid)} />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      <button
        type="button"
        className="add"
        onClick={() => setRows([...rows, { uid: `s${uids++}`, key: "", label: "", kind: "backlog", isDefault: false, isNew: true }])}
      >
        + status
      </button>
      {stranded && (
        <RemapDialog
          title="Some removed statuses still have items."
          stranded={stranded}
          targets={rows.map((r) => ({ value: r.key, label: r.label }))}
          onConfirm={(remap) => void save(remap)}
          onCancel={() => setStranded(null)}
        />
      )}
      {error && <p className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        <button type="button" className="btn btn-primary" disabled={saving || current === original || !keysValid} onClick={() => void save()}>
          Save statuses
        </button>
        {current !== original && (
          <button type="button" className="btn btn-link" onClick={() => setRows(toRows(statuses))}>
            Reset
          </button>
        )}
      </div>
    </div>
  );
}
