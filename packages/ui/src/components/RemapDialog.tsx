import { useState } from "react";
import { InlineSelect, type Option } from "./InlineSelect";
import styles from "./RemapDialog.module.css";

export interface Stranded {
  key: string;
  label: string;
  count: number;
}

interface Props<V extends string | null> {
  title: string;
  stranded: Stranded[];
  targets: Option<V>[];
  onConfirm: (remap: Record<string, V>) => void;
  onCancel: () => void;
}

/** Asks where the items of removed statuses or milestones should go before saving. */
export function RemapDialog<V extends string | null>({ title, stranded, targets, onConfirm, onCancel }: Props<V>) {
  const [remap, setRemap] = useState<Record<string, V>>(() => Object.fromEntries(stranded.map((s) => [s.key, targets[0]!.value])));
  return (
    <div className={styles.dialog} role="dialog" aria-label={title}>
      <p className={styles.title}>{title}</p>
      {stranded.map((s) => (
        <div key={s.key} className={styles.row}>
          <span>
            {s.count} {s.count === 1 ? "item" : "items"} in <strong>{s.label}</strong> move to
          </span>
          <InlineSelect label={`Move ${s.label} to`} value={remap[s.key]!} options={targets} onChange={(v) => setRemap({ ...remap, [s.key]: v })} />
        </div>
      ))}
      <div className={styles.actions}>
        <button type="button" className="btn btn-primary" onClick={() => onConfirm(remap)}>
          Move and save
        </button>
        <button type="button" className="btn btn-link" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
