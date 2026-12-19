import { Plus, Tag } from "lucide-react";
import { useState } from "react";
import { TagBadge } from "../vendor/strata";

interface Props {
  tags: string[];
  onChange: (tags: string[]) => void;
}

/** The item's tags as badges, a click removes one; + Tag types new ones (comma separated, Enter adds). */
export function TagsField({ tags, onChange }: Props) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const commit = () => {
    const added = text
      .split(",")
      .map((t) => t.trim().replace(/^#/, ""))
      .filter((t, i, all) => t && !tags.includes(t) && all.indexOf(t) === i);
    if (added.length) onChange([...tags, ...added]);
    setText("");
  };
  return (
    <div className="st-item-tags">
      <span>
        <Tag aria-hidden="true" />
        Tags
      </span>
      {tags.map((tag) => (
        <TagBadge key={tag} tag={tag} remove={() => onChange(tags.filter((t) => t !== tag))} />
      ))}
      {adding ? (
        <input
          autoFocus
          aria-label="New tag"
          placeholder="Tag + Enter"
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
        <button type="button" className="st-light-btn" onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" />
          Tag
        </button>
      )}
    </div>
  );
}
