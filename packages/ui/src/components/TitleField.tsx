import { useEffect, useState } from "react";

interface Props {
  value: string;
  revision: number;
  onSave: (title: string, baseRevision: number) => void;
}

/** The item's title, edited in place. It wraps instead of truncating; Enter saves, Esc reverts. */
export function TitleField({ value, revision, onSave }: Props) {
  const [draft, setDraft] = useState(value);
  const [base, setBase] = useState<number | null>(null);
  useEffect(() => {
    if (base === null) setDraft(value);
  }, [value, base]);

  return (
    <textarea
      className="st-subject-title"
      aria-label="Title"
      rows={1}
      value={draft}
      onFocus={() => setBase(revision)}
      onChange={(e) => setDraft(e.target.value.replace(/\n/g, " "))}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          setDraft(value);
          setBase(null);
          requestAnimationFrame(() => (document.activeElement as HTMLElement | null)?.blur());
        }
      }}
      onBlur={() => {
        const title = draft.trim();
        if (title && title !== value && base !== null) onSave(title, base);
        else setDraft(value);
        setBase(null);
      }}
    />
  );
}
