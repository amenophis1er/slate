import { useEffect, useRef, useState } from "react";
import { Markdown } from "./Markdown";
import styles from "./MarkdownField.module.css";

interface Props {
  value: string;
  revision: number;
  onSave: (value: string, baseRevision: number) => void;
}

/** Details: shown as sanitized markdown, edited as plain text (click the text or Write) and saved on blur. */
export function MarkdownField({ value, revision, onSave }: Props) {
  const [mode, setMode] = useState<"write" | "preview">(value.trim() ? "preview" : "write");
  const editor = useRef<HTMLTextAreaElement>(null);
  const edit = () => {
    setMode("write");
    requestAnimationFrame(() => editor.current?.focus());
  };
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
          ref={editor}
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
        // A click anywhere in the text starts editing; Write does the same from the keyboard.
        <div
          className={styles.preview}
          title="Click to edit"
          onClick={(e) => {
            if (!(e.target as HTMLElement).closest("a")) edit();
          }}
        >
          {value.trim() ? <Markdown source={value} /> : <span className="caption">Nothing written yet.</span>}
        </div>
      )}
    </section>
  );
}
