import { PenLine } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { progressOf } from "@slate/core/ticks";
import { ChecklistMark } from "./Card";
import { Markdown } from "./Markdown";
import styles from "./MarkdownField.module.css";
import { taskComponents } from "./Tasks";

interface Props {
  value: string;
  revision: number;
  /** `seen` is the text the edit was made from, at `baseRevision`. */
  onSave: (value: string, baseRevision: number, seen: string) => void;
  /** Ticks or unticks the task on a line of the value. */
  onTick: (line: number) => void;
}

/** Details: shown as sanitized markdown, edited as plain text (click the text or Write) and saved on blur. */
export function MarkdownField({ value, revision, onSave, onTick }: Props) {
  const checklist = useMemo(() => progressOf(value), [value]);
  const [mode, setMode] = useState<"write" | "preview">(value.trim() ? "preview" : "write");
  const editor = useRef<HTMLTextAreaElement>(null);
  const edit = () => {
    setMode("write");
    requestAnimationFrame(() => editor.current?.focus());
  };
  const [draft, setDraft] = useState(value);
  const [base, setBase] = useState<{ revision: number; text: string } | null>(null);
  const tick = useRef(onTick);
  tick.current = onTick;
  const tasks = useMemo(() => taskComponents((line) => tick.current(line)), []);
  useEffect(() => {
    if (base === null) setDraft(value);
  }, [value, base]);

  return (
    <div className="st-details-block">
      <div className="st-item-heading">
        <h3>
          Details
          {checklist && <ChecklistMark {...checklist} />}
        </h3>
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
          onFocus={() => setBase({ revision, text: draft })}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Esc leaves the field (saving it), and only that: the item stays open.
            if (e.key === "Escape") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          onBlur={() => {
            if (base !== null && draft !== base.text) onSave(draft, base.revision, base.text);
            setBase(null);
          }}
        />
      ) : value.trim() ? (
        // A click anywhere in the text starts editing; Write does the same from the keyboard.
        <div
          className={styles.preview}
          title="Click to edit"
          onClick={(e) => {
            if (!(e.target as HTMLElement).closest("a, input")) edit();
          }}
        >
          <Markdown className="st-prose" source={value} components={tasks} />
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
