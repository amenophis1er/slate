import { Search } from "lucide-react";
import { useRef, useState } from "react";
import type { Item, Project } from "../api";
import { useKeys } from "../keys";
import { useSearch } from "../queries";
import { MenuItem, PopoverPanel, useDismiss } from "./Popover";
import styles from "./SearchField.module.css";

interface Props {
  workspaceId: string | null;
  projects: Project[];
  onOpen: (item: Item) => void;
}

export function SearchField({ workspaceId, projects, onOpen }: Props) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const results = useSearch(workspaceId, q).data ?? [];
  const shown = open && q.trim().length > 0;
  useDismiss(root, shown, () => setOpen(false));

  useKeys((e) => {
    if (e.key !== "/") return false;
    input.current?.focus();
  });

  const pick = (item: Item | undefined) => {
    if (!item) return;
    setQ("");
    setOpen(false);
    input.current?.blur();
    onOpen(item);
  };
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? "";

  return (
    <div ref={root} className={styles.root}>
      <label className={styles.field}>
        <Search size={14} strokeWidth={1.5} />
        <span className="visually-hidden">Search items</span>
        <input
          ref={input}
          className={styles.input}
          placeholder="Search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, results.length - 1));
            else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
            else if (e.key === "Enter") pick(results[active]);
            else if (e.key === "Escape") {
              setQ("");
              input.current?.blur();
            } else return;
            e.preventDefault();
          }}
        />
        {!q && <kbd>/</kbd>}
      </label>
      {shown && (
        <PopoverPanel align="end" wide>
          {results.length === 0 && <div className={`caption ${styles.empty}`}>No matching items.</div>}
          {results.map((item, i) => (
            <MenuItem key={item.id} active={i === active} onHover={() => setActive(i)} onSelect={() => pick(item)}>
              <span className={styles.title}>{item.title}</span>
              <span className={`mono ${styles.project}`}>{projectName(item.projectId)}</span>
            </MenuItem>
          ))}
        </PopoverPanel>
      )}
    </div>
  );
}
