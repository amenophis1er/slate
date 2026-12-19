import { PenLine } from "lucide-react";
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
    <div className="st-details-block">
      <div className="st-item-heading">
        <h3>Details</h3>
        <div className="st-mode-group" role="group" aria-label="Details mode">
          <button type="button" aria-pressed={mode === "write"} onClick={() => setMode("write")}>
            Write
          </button>
          <button type="button" aria-pressed={mode === "preview"} onClick={() => setMode("preview")}>
            Preview
          </button>
        </div>
      </div>
      {mode === "write" ? (
        <textarea
          ref={editor}
          className="st-markdown-input"
          aria-label="Details"
          placeholder="Write details in Markdown…"
          value={draft}
          onFocus={() => setBase(revision)}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Esc leaves the field (saving it), and only that: the item stays open.
            if (e.key === "Escape") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          onBlur={() => {
            if (draft !== value && base !== null) onSave(draft, base);
            setBase(null);
          }}
        />
      ) : value.trim() ? (
        // A click anywhere in the text starts editing; Write does the same from the keyboard.
        <div
          className={styles.preview}
          title="Click to edit"
          onClick={(e) => {
            if (!(e.target as HTMLElement).closest("a")) edit();
          }}
        >
          <Markdown className="st-prose" source={value} />
        </div>
      ) : (
        <button type="button" className="st-empty-details" onClick={edit}>
          <PenLine aria-hidden="true" />
          Add details
        </button>
      )}
    </div>
  );
}
