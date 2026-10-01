import { useEffect, useState } from "react";
import { Markdown } from "./Markdown";
import styles from "./MarkdownField.module.css";

interface Props {
  value: string;
  revision: number;
  onSave: (value: string, baseRevision: number) => void;
}

/** Details: Write is monospace editing saved on blur, Preview is sanitized markdown. */
export function MarkdownField({ value, revision, onSave }: Props) {
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [draft, setDraft] = useState(value);
  const [base, setBase] = useState<number | null>(null);
  useEffect(() => {
    if (base === null) setDraft(value);
  }, [value, base]);

  return (
    <section className={styles.section}>
      <div className={styles.labelRow}>
        <div className="label">Details</div>
        <div className={styles.toggle} role="tablist" aria-label="Details mode">
          <button type="button" role="tab" aria-selected={mode === "write"} onClick={() => setMode("write")}>
            Write
          </button>
          <button type="button" role="tab" aria-selected={mode === "preview"} onClick={() => setMode("preview")}>
            Preview
          </button>
        </div>
      </div>
      {mode === "write" ? (
        <textarea
          className={styles.editor}
          aria-label="Details"
          placeholder="Add details…"
          value={draft}
          onFocus={() => setBase(revision)}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.currentTarget.blur();
          }}
          onBlur={() => {
            if (draft !== value && base !== null) onSave(draft, base);
            setBase(null);
          }}
        />
      ) : (
        <div className={styles.preview}>{value.trim() ? <Markdown source={value} /> : <span className="caption">Nothing written yet.</span>}</div>
      )}
    </section>
  );
}
