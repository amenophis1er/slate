import { useEffect, useState } from "react";
import styles from "./Settings.module.css";

interface Props {
  value: string;
  label: string;
  placeholder?: string;
  /** An empty value is a valid save (descriptions); names need text. */
  allowEmpty?: boolean;
  onSave: (value: string) => void;
}

/** A one-line setting: an input with a Save button that is enabled once the text differs. Esc reverts. */
export function LineField({ value, label, placeholder, allowEmpty = false, onSave }: Props) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const next = draft.trim();
  const dirty = next !== value && (allowEmpty || next.length > 0);
  return (
    <form
      className={styles.inline}
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty) onSave(next);
      }}
    >
      <input
        className={`input ${styles.lineInput}`}
        aria-label={label}
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && draft !== value) {
            e.stopPropagation();
            setDraft(value);
          }
        }}
      />
      <button type="submit" className="btn" disabled={!dirty}>
        Save
      </button>
    </form>
  );
}
