import { useEffect, useState } from "react";

interface Props {
  value: string;
  /** `seen` is the title the edit was made from. */
  onSave: (title: string, seen: string) => void;
}

/** The item's title, edited in place. It wraps instead of truncating; Enter saves, Esc reverts. */
export function TitleField({ value, onSave }: Props) {
  const [draft, setDraft] = useState(value);
  const [base, setBase] = useState<string | null>(null);
  useEffect(() => {
    if (base === null) setDraft(value);
  }, [value, base]);

  return (
    <textarea
      className="st-subject-title"
      aria-label="Title"
      rows={1}
      value={draft}
      onFocus={() => setBase(draft)}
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
        if (title && base !== null && title !== base) onSave(title, base);
        else setDraft(value);
        setBase(null);
      }}
    />
  );
}
