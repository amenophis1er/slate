import { DndContext, type DragEndEvent, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { ApiError, type Status, type StatusInput, type StatusKind } from "../api";
import { useUnsaved } from "../settled";
import { Button, IconButton } from "../vendor/strata";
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

function SortableRow({ row, name, onChange, onRemove, canRemove }: { row: Row; name: string; onChange: (r: Row) => void; onRemove: () => void; canRemove: boolean }) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: row.uid });
  return (
    <div
      ref={setNodeRef}
      className={`${styles.row} ${isDragging ? styles.dragging : ""}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <button type="button" className={styles.handle} aria-label={`Reorder ${row.label || "status"}`} {...attributes} {...listeners}>
        <GripVertical aria-hidden />
      </button>
      <input
        className={styles.labelInput}
        aria-label="Label"
        placeholder="Label"
        value={row.label}
        onChange={(e) => onChange({ ...row, label: e.target.value, key: row.isNew ? slug(e.target.value) : row.key })}
      />
      {row.isNew ? (
        <input className={styles.keyInput} aria-label="Key" placeholder="key" value={row.key} onChange={(e) => onChange({ ...row, key: e.target.value })} />
      ) : (
        <code className={styles.key} title={row.key}>
          {row.key}
        </code>
      )}
      <select className={styles.kind} aria-label="Kind" value={row.kind} onChange={(e) => onChange({ ...row, kind: e.target.value as StatusKind })}>
        {KINDS.map((k) => (
          <option key={k} value={k}>
            {k}
          </option>
        ))}
      </select>
      <label className={styles.default}>
        <input type="radio" name={name} checked={row.isDefault} onChange={() => onChange({ ...row, isDefault: true })} />
        Default
      </label>
      <IconButton label={`Remove ${row.label}`} disabled={!canRemove} onClick={onRemove}>
        <X aria-hidden />
      </IconButton>
    </div>
  );
}

/** Reorder, relabel, re-kind, add and remove statuses; removing a key in use asks where its items go. */
export function StatusesEditor({ statuses, onSave }: Props) {
  const [rows, setRows] = useState(() => toRows(statuses));
  const [stranded, setStranded] = useState<Stranded[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const name = `default-status-${useId()}`;
  const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const original = JSON.stringify(statuses.map(({ key, label, kind, isDefault }) => ({ key, label, kind, isDefault })));
  const current = JSON.stringify(rows.map(({ key, label, kind, isDefault }) => ({ key, label, kind, isDefault })));
  useUnsaved(current !== original);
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
              <SortableRow key={row.uid} row={row} name={name} canRemove={rows.length > 1} onChange={(r) => update(row.uid, r)} onRemove={() => remove(row.uid)} />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      <div className={styles.more}>
        <Button tone="quiet" onClick={() => setRows([...rows, { uid: `s${uids++}`, key: "", label: "", kind: "backlog", isDefault: false, isNew: true }])}>
          <Plus aria-hidden />
          Add a status
        </Button>
      </div>
      {stranded && (
        <RemapDialog
          title="Some removed statuses still have items."
          stranded={stranded}
          targets={rows.map((r) => ({ value: r.key, label: r.label }))}
          onConfirm={(remap) => void save(remap)}
          onCancel={() => setStranded(null)}
        />
      )}
      {!keysValid && !rows.some((r) => r.isNew && !r.label.trim()) && <p role="alert">Every status needs a label and a different key: lower case letters, digits, _ or -.</p>}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className="st-pref-save">
        {current !== original && <Button onClick={() => setRows(toRows(statuses))}>Reset</Button>}
        <Button tone="primary" disabled={saving || current === original || !keysValid} onClick={() => void save()}>
          Save statuses
        </Button>
      </div>
    </div>
  );
}
