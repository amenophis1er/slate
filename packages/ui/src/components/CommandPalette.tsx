import { Search } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Item, Project } from "../api";
import { type Command, filterCommands, step } from "../commands";
import { useSearch } from "../queries";
import styles from "./CommandPalette.module.css";
import { useDismiss } from "./Popover";

interface Props {
  commands: Command[];
  workspaceId: string | null;
  projects: Project[];
  statusLabel: (projectId: string, key: string) => string;
  onOpenItem: (item: Item) => void;
  onClose: () => void;
}

type Row = { kind: "command"; command: Command } | { kind: "item"; item: Item };

/** ⌘K: filter actions and search items across the workspace; Enter runs the action or opens the item. */
export function CommandPalette({ commands, workspaceId, projects, statusLabel, onOpenItem, onClose }: Props) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [previous] = useState(() => document.activeElement as HTMLElement | null);
  const search = useSearch(workspaceId, q);
  useDismiss(root, true, onClose);

  // Focus returns to wherever it was when the palette opened.
  useEffect(() => {
    input.current?.focus();
    return () => previous?.focus?.();
  }, [previous]);

  const shownCommands = filterCommands(commands, q);
  const items = q.trim() ? (search.data ?? []) : [];
  const rows: Row[] = [...shownCommands.map((command) => ({ kind: "command" as const, command })), ...items.map((item) => ({ kind: "item" as const, item }))];
  const current = Math.min(active, Math.max(rows.length - 1, 0));

  useLayoutEffect(() => {
    list.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const run = (row: Row | undefined) => {
    if (!row) return;
    onClose();
    if (row.kind === "command") row.command.run();
    else onOpenItem(row.item);
  };
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? "";
  const optionId = (i: number) => `palette-option-${i}`;

  const row = (r: Row, i: number) => (
    <div
      key={r.kind === "command" ? r.command.id : r.item.id}
      id={optionId(i)}
      data-index={i}
      role="option"
      aria-selected={i === current}
      className={styles.row}
      onPointerMove={() => setActive(i)}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => run(r)}
    >
      {r.kind === "command" ? (
        <>
          <span className={styles.text}>
            {r.command.label}
            {r.command.detail && <span className={`mono ${styles.detail}`}>{r.command.detail}</span>}
          </span>
          {r.command.meta && <span className={`mono ${styles.meta}`}>{r.command.meta}</span>}
          {r.command.hint && <kbd>{r.command.hint}</kbd>}
        </>
      ) : (
        <>
          <span className={styles.text}>{r.item.title}</span>
          <span className={`mono ${styles.meta}`}>{projectName(r.item.projectId)}</span>
          <span className={`caption ${styles.status}`}>{statusLabel(r.item.projectId, r.item.status)}</span>
        </>
      )}
    </div>
  );

  return (
    <div ref={root} className={styles.palette} role="dialog" aria-label="Command palette">
      <label className={styles.field}>
        <Search size={14} strokeWidth={1.5} />
        <span className="visually-hidden">Search actions and items</span>
        <input
          ref={input}
          className={styles.input}
          placeholder="Type a command or search items"
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={rows.length ? optionId(current) : undefined}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) setActive(step(current, 1, rows.length));
            else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) setActive(step(current, -1, rows.length));
            else if (e.key === "Enter") run(rows[current]);
            else return;
            e.preventDefault();
          }}
        />
        <kbd>esc</kbd>
      </label>
      <div ref={list} id="palette-list" role="listbox" aria-label="Results" className={styles.list}>
        {shownCommands.length > 0 && <div className={`label ${styles.group}`}>Actions</div>}
        {shownCommands.map((command, i) => row({ kind: "command", command }, i))}
        {items.length > 0 && <div className={`label ${styles.group}`}>Items</div>}
        {items.map((item, i) => row({ kind: "item", item }, shownCommands.length + i))}
        {rows.length === 0 && !search.isFetching && <p className={`caption ${styles.empty}`}>Nothing matches.</p>}
      </div>
    </div>
  );
}
