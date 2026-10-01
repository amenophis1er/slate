import { Moon, Settings, Sun } from "lucide-react";
import type { Item, Project, WorkspaceWithCounts } from "../api";
import { useTheme } from "../theme";
import type { View } from "../url";
import styles from "./Header.module.css";
import { SearchField } from "./SearchField";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

const VIEWS: { id: View; label: string }[] = [
  { id: "board", label: "Board" },
  { id: "roadmap", label: "Roadmap" },
  { id: "workspace", label: "Workspace" },
];

interface HeaderProps {
  home: boolean;
  onHome: () => void;
  workspaces: WorkspaceWithCounts[];
  workspaceId: string | null;
  project: Project | null;
  projects: Project[];
  view: View;
  onView: (view: View) => void;
  onWorkspace: (id: string) => void;
  onOpenItem: (item: Item) => void;
  onPalette: () => void;
}

const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl ";

export function Header({ home, onHome, workspaces, workspaceId, project, projects, view, onView, onWorkspace, onOpenItem, onPalette }: HeaderProps) {
  const theme = useTheme();
  return (
    <header className={styles.header}>
      <a
        href={location.pathname}
        className={styles.mark}
        aria-label="Home"
        aria-current={home ? "page" : undefined}
        title="Home (g h)"
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onHome();
        }}
      >
        <span className={styles.dot} />
      </a>
      {home ? (
        <span className={styles.here}>Home</span>
      ) : (
        <>
          <WorkspaceSwitcher workspaces={workspaces} currentId={workspaceId} onSelect={onWorkspace} onManage={() => onView("settings")} />
          {project && (
            <>
              <span className={styles.sep}>/</span>
              <span className={styles.project}>{project.name}</span>
            </>
          )}
          <div className={styles.segmented} role="tablist" aria-label="View">
            {VIEWS.map((v) => (
              <button key={v.id} type="button" role="tab" aria-selected={view === v.id} onClick={() => onView(v.id)}>
                {v.label}
              </button>
            ))}
          </div>
        </>
      )}
      <div className={styles.grow} />
      <SearchField workspaceId={workspaceId} projects={projects} onOpen={onOpenItem} />
      <button type="button" className={`btn btn-ghost ${styles.palette}`} aria-label="Command palette" title="Command palette" onClick={onPalette}>
        <kbd>{MOD}K</kbd>
      </button>
      <button type="button" className="btn btn-ghost" aria-label="Toggle theme" title="Toggle theme" onClick={theme.toggle}>
        {theme.dark ? <Moon size={16} strokeWidth={1.5} /> : <Sun size={16} strokeWidth={1.5} />}
      </button>
      <button
        type="button"
        className="btn btn-ghost"
        aria-label="Settings"
        title="Settings"
        aria-pressed={view === "settings"}
        onClick={() => onView("settings")}
      >
        <Settings size={16} strokeWidth={1.5} />
      </button>
    </header>
  );
}
