import { CircleHelp, Moon, Settings, Sun } from "lucide-react";
import type { Item, Project, WorkspaceWithCounts } from "../api";
import { useTheme } from "../theme";
import type { View } from "../url";
import styles from "./Header.module.css";
import { Logo } from "./Logo";
import { SearchField } from "./SearchField";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

/** `short`: the label on narrow screens, where the tabs share one row of 390px. */
const VIEWS: { id: View; label: string; short?: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "board", label: "Board" },
  { id: "roadmap", label: "Roadmap" },
  { id: "architecture", label: "Architecture", short: "Arch" },
  { id: "notes", label: "Notes" },
  { id: "artifacts", label: "Artifacts" },
  { id: "workspace", label: "Workspace" },
];

const sameName = (a: string, b: string | undefined) => a.toLowerCase() === b?.toLowerCase();

interface HeaderProps {
  home: boolean;
  onHome: () => void;
  workspaces: WorkspaceWithCounts[];
  workspaceId: string | null;
  project: Project | null;
  projects: Project[];
  /** The workspace holds just this project: its name is shown once and there is no Workspace tab. */
  solo: boolean;
  /** The project has docs/architecture views: the Architecture tab shows only then. */
  architecture: boolean;
  /** The project has notes (Claude Code's memories of it): the Notes tab shows only then. */
  notes: boolean;
  /** The project has artifacts: the Artifacts tab shows only then. */
  artifacts: boolean;
  /** The personal space: it has its artifacts and nothing else. */
  personal: boolean;
  view: View;
  onView: (view: View) => void;
  onWorkspace: (id: string) => void;
  onOpenItem: (item: Item) => void;
  onPalette: () => void;
  /** Opens Settings on a tab (`agents`), or on its first. */
  onSettings: (tab: string | null) => void;
  /** The Settings tab on show. */
  settingsTab: string | null;
}

const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl ";

export function Header({ home, onHome, workspaces, workspaceId, project, projects, solo, architecture, notes, artifacts, personal, view, onView, onWorkspace, onOpenItem, onPalette, onSettings, settingsTab }: HeaderProps) {
  const theme = useTheme();
  return (
    <header className={styles.header}>
      <a
        href="/"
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
        <Logo />
      </a>
      {home ? (
        <span className={styles.here}>Home</span>
      ) : (
        <>
          <WorkspaceSwitcher workspaces={workspaces} currentId={workspaceId} onSelect={onWorkspace} onManage={() => onSettings("workspace")} />
          {project && !(solo && sameName(project.name, workspaces.find((w) => w.id === workspaceId)?.name)) && (
            <>
              <span className={styles.sep}>/</span>
              <span className={styles.project}>{project.name}</span>
            </>
          )}
          <div className={styles.segmented} role="tablist" aria-label="View">
            {VIEWS.filter((v) => !(solo && v.id === "workspace") && (architecture || v.id !== "architecture") && (notes || v.id !== "notes") && (artifacts || v.id !== "artifacts") && (!personal || v.id === "artifacts")).map((v) => (
              <button key={v.id} type="button" role="tab" aria-selected={view === v.id} onClick={() => onView(v.id)}>
                {v.short ? (
                  <>
                    <span className={styles.long}>{v.label}</span>
                    <span className={styles.short} aria-hidden="true">
                      {v.short}
                    </span>
                  </>
                ) : (
                  v.label
                )}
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
        aria-label="Help"
        title="Help: connecting agents, what they can do, and shortcuts"
        aria-pressed={view === "settings" && (settingsTab === "agents" || settingsTab === "shortcuts")}
        onClick={() => onSettings("agents")}
      >
        <CircleHelp size={16} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        className="btn btn-ghost"
        aria-label="Settings"
        title="Settings"
        aria-pressed={view === "settings" && settingsTab !== "agents" && settingsTab !== "shortcuts"}
        onClick={() => onSettings(null)}
      >
        <Settings size={16} strokeWidth={1.5} />
      </button>
    </header>
  );
}
