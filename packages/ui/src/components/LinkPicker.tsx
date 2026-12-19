import { Search } from "lucide-react";
import { useRef, useState } from "react";
import type { Item } from "../api";
import { useSearch } from "../queries";
import styles from "./LinkPicker.module.css";
import { useDismiss } from "./Popover";

interface Props {
  /** The relationship being added, for the field's placeholder: "Blocked by · Search items". */
  label: string;
  workspaceId: string;
  exclude: Set<string>;
  /** Why the last pick was refused (a blocking cycle). */
  error: string | null;
  projectName: (id: string) => string;
  onPick: (item: Item) => void;
  onClose: () => void;
}

/** Type to search items in the workspace, Enter to pick the highlighted one; Esc or a press outside closes it. */
export function LinkPicker({ label, workspaceId, exclude, error, projectName, onPick, onClose }: Props) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const results = (useSearch(workspaceId, q).data ?? []).filter((i) => !exclude.has(i.id));
  useDismiss(root, true, onClose);

  return (
    <div ref={root} className="st-item-picker">
      <div>
        <Search aria-hidden="true" />
        <input
          autoFocus
          placeholder={`${label} · Search items`}
          aria-label="Search items to link"
          role="combobox"
          aria-expanded={q.trim() !== ""}
          aria-controls="link-results"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, results.length - 1));
            else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
            else if (e.key === "Enter" && results[active]) onPick(results[active]);
            else return;
            e.preventDefault();
          }}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      {q.trim() && (
        <div id="link-results" role="listbox" aria-label="Items" className={styles.results}>
          {results.map((item, i) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={i === active}
              className={i === active ? styles.active : undefined}
              onMouseEnter={() => setActive(i)}
              onClick={() => onPick(item)}
            >
              {item.key && <code>{item.key}</code>}
              <span className={styles.title}>{item.title}</span>
              <small>{projectName(item.projectId)}</small>
            </button>
          ))}
          {results.length === 0 && <small>No matching items</small>}
        </div>
      )}
    </div>
  );
}
