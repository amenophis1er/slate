import { X } from "lucide-react";
import { useState } from "react";
import styles from "./TagsField.module.css";

interface Props {
  tags: string[];
  onChange: (tags: string[]) => void;
}

export function TagsField({ tags, onChange }: Props) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const commit = () => {
    const added = text
      .split(",")
      .map((t) => t.trim())
      .filter((t) => t && !tags.includes(t));
    if (added.length) onChange([...tags, ...added]);
    setText("");
  };
  return (
    <section className={styles.section}>
      <div className="label">Tags</div>
      <div className={styles.tags}>
        {tags.map((tag, i) => (
          <span key={tag} className={styles.tag}>
            {i > 0 && <span className={styles.dot}>·</span>}
            {tag}
            <button type="button" className={styles.remove} aria-label={`Remove tag ${tag}`} onClick={() => onChange(tags.filter((t) => t !== tag))}>
              <X size={12} strokeWidth={1.5} />
            </button>
          </span>
        ))}
        {adding ? (
          <input
            autoFocus
            className={`input ${styles.input}`}
            aria-label="New tag"
            placeholder="tag"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => {
              commit();
              setAdding(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setText("");
                setAdding(false);
              } else if (e.key === "Backspace" && !text && tags.length) onChange(tags.slice(0, -1));
            }}
          />
        ) : (
          <button type="button" className="add" onClick={() => setAdding(true)}>
            + tag
          </button>
        )}
      </div>
    </section>
  );
}
