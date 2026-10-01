import { useRef, useState } from "react";
import type { Item } from "../api";
import { useSearch } from "../queries";
import styles from "./LinkPicker.module.css";
import { MenuItem, PopoverPanel, useDismiss } from "./Popover";

interface Props {
  workspaceId: string;
  exclude: Set<string>;
  projectName: (id: string) => string;
  onPick: (item: Item) => void;
  onClose: () => void;
}

/** Type to search items in the workspace, Enter to pick the highlighted one. */
export function LinkPicker({ workspaceId, exclude, projectName, onPick, onClose }: Props) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const results = (useSearch(workspaceId, q).data ?? []).filter((i) => !exclude.has(i.id));
  useDismiss(root, true, onClose);

  return (
    <div ref={root} className={styles.root}>
      <input
        autoFocus
        className="input"
        placeholder="Search items"
        aria-label="Search items to link"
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
      {q.trim() && (
        <PopoverPanel wide>
          {results.length === 0 && <div className={`caption ${styles.empty}`}>No matching items.</div>}
          {results.map((item, i) => (
            <MenuItem key={item.id} active={i === active} onHover={() => setActive(i)} onSelect={() => onPick(item)}>
              <span className={styles.title}>{item.title}</span>
              <span className={`mono ${styles.project}`}>{projectName(item.projectId)}</span>
            </MenuItem>
          ))}
        </PopoverPanel>
      )}
    </div>
  );
}
