import { Lock } from "lucide-react";
import { useState } from "react";
import type { Board, OverviewWorkspace, Project } from "../api";
import { cardCounts } from "../board";
import styles from "./Sidebar.module.css";

interface Props {
  projects: Project[];
  boards: Map<string, Board>;
  currentId: string | null;
  onSelect: (id: string) => void;
}

export function Sidebar({ projects, boards, currentId, onSelect }: Props) {
  const [showArchived, setShowArchived] = useState(false);
  const archived = projects.filter((p) => p.archived);
  const visible = projects.filter((p) => !p.archived || showArchived || p.id === currentId);
  return (
    <nav className={styles.sidebar} aria-label="Projects">
      <div className={`label ${styles.group}`}>Projects</div>
      {visible.map((p) => {
        const { active, blocked } = cardCounts(boards.get(p.id));
        return (
          <button
            key={p.id}
            type="button"
            className={`${styles.row} ${p.archived ? styles.archived : ""}`}
            aria-current={p.id === currentId}
            title={p.path}
            onClick={() => onSelect(p.id)}
          >
            <span className={styles.initial} aria-hidden>
              {p.name.slice(0, 2)}
            </span>
            <span className={styles.name}>{p.name}</span>
            {blocked > 0 && (
              <span className={`mono ${styles.count} ${styles.warn}`} title={`${blocked} blocked`}>
                <Lock size={12} strokeWidth={1.5} />
                {blocked}
              </span>
            )}
            <span className={`mono ${styles.count} ${active === 0 ? styles.dim : ""}`} title={`${active} active`}>
              {active}
            </span>
          </button>
        );
      })}
      {projects.length === 0 && <div className={`caption ${styles.empty}`}>No projects. Scan the workspace in settings.</div>}
      {archived.length > 0 && (
        <button type="button" className={`${styles.row} ${styles.muted}`} onClick={() => setShowArchived(!showArchived)}>
          <span className={styles.name}>{showArchived ? "Hide archived" : "Show archived"}</span>
          <span className={`mono ${styles.count} ${styles.dim}`}>{archived.length}</span>
        </button>
      )}
    </nav>
  );
}

interface WorkspaceListProps {
  workspaces: OverviewWorkspace[];
  onSelect: (id: string) => void;
}

/** On Home the sidebar lists workspaces instead of one workspace's projects; nothing is selected. */
export function WorkspaceSidebar({ workspaces, onSelect }: WorkspaceListProps) {
  return (
    <nav className={styles.sidebar} aria-label="Workspaces">
      <div className={`label ${styles.group}`}>Workspaces</div>
      {workspaces.map((w) => {
        const count = w.projects.filter((p) => !p.archived).length;
        return (
          <button key={w.id} type="button" className={styles.row} title={w.rootPath} onClick={() => onSelect(w.id)}>
            <span className={styles.initial} aria-hidden>
              {w.name.slice(0, 2)}
            </span>
            <span className={styles.name}>{w.name}</span>
            <span className={`mono ${styles.count} ${count === 0 ? styles.dim : ""}`} title={`${count} projects`}>
              {count}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
