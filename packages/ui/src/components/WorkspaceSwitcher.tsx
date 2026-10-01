import { Check, ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import type { WorkspaceWithCounts } from "../api";
import { MenuItem, PopoverPanel, useDismiss } from "./Popover";
import styles from "./WorkspaceSwitcher.module.css";

interface Props {
  workspaces: WorkspaceWithCounts[];
  currentId: string | null;
  onSelect: (id: string) => void;
  onManage: () => void;
}

export function WorkspaceSwitcher({ workspaces, currentId, onSelect, onManage }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useDismiss(ref, open, close);
  const current = workspaces.find((w) => w.id === currentId);
  return (
    <div ref={ref} className={styles.root}>
      <button type="button" className={styles.trigger} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={styles.dot} />
        <span className={styles.name}>{current?.name ?? "No workspace"}</span>
        <ChevronDown size={12} strokeWidth={1.5} />
      </button>
      {open && (
        <PopoverPanel>
          <div role="listbox" aria-label="Workspaces">
            {workspaces.map((w) => (
              <MenuItem
                key={w.id}
                selected={w.id === currentId}
                onSelect={() => {
                  close();
                  onSelect(w.id);
                }}
              >
                <span className={styles.itemName}>{w.name}</span>
                <span className={`mono ${styles.count}`}>{w.projectCount}</span>
                <span className={styles.check}>{w.id === currentId && <Check size={14} strokeWidth={1.5} />}</span>
              </MenuItem>
            ))}
          </div>
          <div className={styles.rule} />
          <MenuItem
            onSelect={() => {
              close();
              onManage();
            }}
          >
            <span className={styles.manage}>Manage workspaces</span>
          </MenuItem>
        </PopoverPanel>
      )}
    </div>
  );
}
