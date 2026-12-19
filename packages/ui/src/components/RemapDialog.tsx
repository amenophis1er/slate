import { useState } from "react";
import { Button } from "../vendor/strata";
import styles from "./RemapDialog.module.css";

export interface Stranded {
  key: string;
  label: string;
  count: number;
}

export interface Target<V extends string | null> {
  value: V;
  label: string;
}

interface Props<V extends string | null> {
  title: string;
  stranded: Stranded[];
  targets: Target<V>[];
  onConfirm: (remap: Record<string, V>) => void;
  onCancel: () => void;
}

/** Asks where the items of removed statuses or milestones should go before saving. */
export function RemapDialog<V extends string | null>({ title, stranded, targets, onConfirm, onCancel }: Props<V>) {
  const [remap, setRemap] = useState<Record<string, V>>(() => Object.fromEntries(stranded.map((s) => [s.key, targets[0]!.value])));
  // A select's values are strings: null (no milestone) travels as the empty string.
  const encode = (v: V) => v ?? "";
  const decode = (s: string) => targets.find((t) => encode(t.value) === s)!.value;
  return (
    <div className={styles.dialog} role="dialog" aria-label={title}>
      <h3>{title}</h3>
      {stranded.map((s) => (
        <div key={s.key} className={`st-pref-line ${styles.row}`}>
          <span>
            {s.count} {s.count === 1 ? "item" : "items"} in <strong>{s.label}</strong> move to
          </span>
          <select aria-label={`Move ${s.label} to`} value={encode(remap[s.key]!)} onChange={(e) => setRemap({ ...remap, [s.key]: decode(e.target.value) })}>
            {targets.map((t) => (
              <option key={encode(t.value)} value={encode(t.value)}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      ))}
      <div className="st-pref-save">
        <Button onClick={onCancel}>Cancel</Button>
        <Button tone="primary" onClick={() => onConfirm(remap)}>
          Move and save
        </Button>
      </div>
    </div>
  );
}
