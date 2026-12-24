import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Boxes, ChevronRight, Folder, Info, Keyboard, type LucideIcon, Monitor, Moon, Network, Sun, SunMoon } from "lucide-react";
import { Fragment, useLayoutEffect, useRef } from "react";
import { type ProjectDetail, type Status, type StatusInput, type WorkspaceWithCounts, api } from "../api";
import { keys } from "../queries";
import { type Appearance, useTheme } from "../theme";
import { releaseNotes, type useUpdate } from "../update";
import { Button, PageSurface, SettingsNavigation } from "../vendor/strata";
import { AgentsHelp } from "./AgentsHelp";
import { MilestonesEditor } from "./MilestonesEditor";
import { ProjectSettings } from "./ProjectSettings";
import styles from "./Settings.module.css";
import { Shortcuts } from "./Shortcuts";
import { StatusesEditor } from "./StatusesEditor";
import { WorkspaceSettings } from "./WorkspaceSettings";

interface Props {
  workspaces: WorkspaceWithCounts[];
  workspaceId: string | null;
  project: ProjectDetail | null;
  update: ReturnType<typeof useUpdate>;
  onWorkspace: (id: string) => void;
  /** Opens a project created in the Workspace section. */
  onProject: (id: string) => void;
  /** The Workspace section's new-project form is asked for; `onNewProject` once it has the focus. */
  newProject: boolean;
  onNewProject: () => void;
  /** After a delete: slate's folders that stay, as there are files in them. */
  onProjectDeleted: (kept: string[]) => void;
  onWorkspaceDeleted: (kept: string[]) => void;
  /** Those folders, said once here: the page of what was deleted is gone. */
  kept: string[];
  /** The tab on show, from the address; null for the first one. */
  tab: string | null;
  onTab: (tab: string) => void;
}

export type SettingsTab = "project" | "workspace" | "appearance" | "agents" | "shortcuts" | "about";

interface Section {
  id: SettingsTab;
  label: string;
  Icon: LucideIcon;
  title: string;
  description: string;
}

function uptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  return `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h`;
}

const CHOICES: [Appearance, string, LucideIcon][] = [
  ["light", "Light", Sun],
  ["dark", "Dark", Moon],
  ["system", "System", Monitor],
];

/** Light, dark or the device's own, each with a small picture of the app in it. */
function ThemeChoices({ appearance, onChange }: { appearance: Appearance; onChange: (next: Appearance) => void }) {
  return (
    <div className="st-theme-choices" role="group" aria-label="Appearance">
      {CHOICES.map(([value, name, Icon]) => (
        <button key={value} type="button" aria-pressed={appearance === value} onClick={() => onChange(value)}>
          <span className={`st-theme-preview st-${value}`} aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </span>
          <span>
            <Icon aria-hidden />
            {name}
          </span>
        </button>
      ))}
    </div>
  );
}

const signature = (statuses: Status[]) => statuses.map((s) => `${s.key}:${s.label}:${s.kind}:${s.isDefault}`).join("|");

/** The delete buttons are at the foot of the page. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: "center" });

/** Settings, one section at a time: the section is in the address (`tab`), so a reload or a link keeps it. */
export function Settings({ workspaces, workspaceId, project, update, onWorkspace, onProject, newProject, onNewProject, onProjectDeleted, onWorkspaceDeleted, kept, tab, onTab }: Props) {
  const qc = useQueryClient();
  const theme = useTheme();
  const page = useRef<HTMLDivElement>(null);
  const workspace = workspaces.find((w) => w.id === workspaceId);
  const sections: Section[] = [
    ...(project ? [{ id: "project", label: "Project", Icon: Folder, title: project.name, description: "Project details and workflow" } as Section] : []),
    {
      id: "workspace",
      label: "Workspace",
      Icon: Boxes,
      title: workspace?.name ?? "Workspaces",
      description: workspace ? "Workspace defaults and projects" : "Create a workspace for a folder that holds your repositories.",
    },
    { id: "appearance", label: "Appearance", Icon: SunMoon, title: "Appearance", description: "How Slate looks in this browser" },
    { id: "agents", label: "Agents & MCP", Icon: Network, title: "Agents & MCP", description: "Connect an assistant to your local Slate service." },
    { id: "shortcuts", label: "Shortcuts", Icon: Keyboard, title: "Shortcuts", description: "Use these shortcuts outside text fields." },
    { id: "about", label: "About", Icon: Info, title: "About", description: "The local Slate service" },
  ];
  const current = sections.find((s) => s.id === tab) ?? sections[0]!;
  const wsStatuses = useQuery({
    queryKey: keys.workspaceStatuses(workspaceId ?? ""),
    queryFn: () => api.workspaceStatuses(workspaceId!),
    enabled: !!workspaceId && current.id === "workspace",
  });
  const health = useQuery({ queryKey: keys.health, queryFn: api.health, refetchInterval: 30_000 });

  // On a phone the section strip scrolls sideways: keep the chosen one in view.
  useLayoutEffect(() => {
    page.current?.parentElement?.querySelector(".st-view-switch [aria-pressed=true]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [current.id]);

  const refresh = () => qc.invalidateQueries({ predicate: (q) => ["project", "board", "statuses", "item"].includes(String(q.queryKey[0])) });
  const saveProjectStatuses = async (statuses: StatusInput[], remap?: Record<string, string>) => {
    if (project) await api.setProjectStatuses(project.id, statuses, remap);
    await refresh();
  };
  const saveWorkspaceStatuses = async (statuses: StatusInput[], remap?: Record<string, string>) => {
    if (workspaceId) await api.setWorkspaceStatuses(workspaceId, statuses, remap);
    await refresh();
  };

  return (
    <PageSurface kind="prefs">
      <SettingsNavigation sections={sections} selected={current.id} onChange={onTab} />
      <div ref={page} className="st-pref-content">
        <h2 className="st-pref-title">{current.title}</h2>
        <p>{current.description}</p>
        {kept.length > 0 && (
          <p ref={intoView} className="st-artifact-note" role="status">
            {kept.length === 1 ? "Deleted. The folder slate kept for the project has files in it, so it stays: " : "Deleted. The folders slate kept for these projects have files in them, so they stay: "}
            {kept.map((folder, i) => (
              <Fragment key={folder}>
                {i > 0 && ", "}
                <code>{folder}</code>
              </Fragment>
            ))}
          </p>
        )}

        {current.id === "project" && project && (
          <>
            <ProjectSettings project={project} onDeleted={onProjectDeleted}>
              <div className={styles.workflow}>
                <div className="st-pref-group">
                  <h2>Statuses</h2>
                  {project.inheritsStatuses ? (
                    <>
                      <p>This project uses the workspace statuses.</p>
                      <div className="st-pref-save">
                        <Button onClick={() => void saveProjectStatuses(project.statuses)}>Override for this project</Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <StatusesEditor key={`project:${signature(project.statuses)}`} statuses={project.statuses} onSave={saveProjectStatuses} />
                      <Button tone="quiet" className={styles.revert} onClick={() => void saveProjectStatuses([])}>
                        Use the workspace statuses instead
                      </Button>
                    </>
                  )}
                </div>
                <div className="st-pref-group">
                  <h2>Milestones</h2>
                  <p className="st-artifact-note">Order sets the roadmap. Items without a milestone are listed last.</p>
                  <MilestonesEditor
                    key={project.milestones.join("|")}
                    milestones={project.milestones}
                    onSave={async (milestones, remap) => {
                      await api.updateProject(project.id, { milestones, ...(remap ? { remap } : {}) });
                      await refresh();
                    }}
                  />
                </div>
              </div>
            </ProjectSettings>
          </>
        )}

        {current.id === "workspace" && (
          <WorkspaceSettings workspaces={workspaces} currentId={workspaceId} onSelect={onWorkspace} onProject={onProject} newProject={newProject} onNewProject={onNewProject} onDeleted={onWorkspaceDeleted}>
            {workspace && wsStatuses.data && (
              <div className="st-pref-group">
                <h2>Default statuses</h2>
                <p className="st-artifact-note">Every project in {workspace.name} uses these, unless it overrides them.</p>
                <StatusesEditor key={`workspace:${signature(wsStatuses.data)}`} statuses={wsStatuses.data} onSave={saveWorkspaceStatuses} />
              </div>
            )}
          </WorkspaceSettings>
        )}

        {current.id === "appearance" && (
          <>
            <ThemeChoices appearance={theme.appearance} onChange={theme.set} />
            <p className="st-artifact-note">System follows this device’s appearance. Currently using {theme.dark ? "dark" : "light"} mode.</p>
          </>
        )}

        {current.id === "agents" && <AgentsHelp />}
        {current.id === "shortcuts" && <Shortcuts />}

        {current.id === "about" && (
          <>
            <div className="st-pref-group" role="region" aria-label="Service">
              <h2>Service</h2>
              {health.data && (
                <>
                  <div className="st-pref-line">
                    Status
                    <span className={styles.running}>
                      <span className={styles.dot} aria-hidden /> Running
                    </span>
                  </div>
                  <div className="st-pref-line">
                    Version
                    <code>{health.data.version ?? "unknown"}</code>
                  </div>
                  {update.news?.kind !== "behind" && health.data.updateAvailable === true && typeof health.data.latestVersion === "string" && (
                    <div className="st-pref-line">
                      Update available
                      <span className={styles.update}>
                        <a href={releaseNotes(health.data.latestVersion)} target="_blank" rel="noreferrer">
                          What’s new
                        </a>
                        <Button disabled={update.busy || update.news?.kind === "updating"} onClick={() => void update.install()}>
                          Update to {health.data.latestVersion}
                        </Button>
                      </span>
                    </div>
                  )}
                  {/* The sidebar's notice says it too, but it may be folded away. */}
                  {update.problem && <p role="alert">{update.problem}</p>}
                  {update.steps && <pre className={styles.steps}>{update.steps.join("\n")}</pre>}
                  <div className="st-pref-line">
                    Uptime
                    <code>{typeof health.data.uptime === "number" ? uptime(Math.floor(health.data.uptime)) : "unknown"}</code>
                  </div>
                  <div className="st-pref-line">
                    Process
                    <code>pid {health.data.pid}</code>
                  </div>
                  <div className="st-pref-line">
                    Schema
                    <code>v{health.data.schemaVersion}</code>
                  </div>
                  {health.data.browser !== undefined && (
                    <div className="st-pref-line">
                      Draws HTML frames and PDFs
                      {health.data.browser ? <code title={health.data.browser.path}>{health.data.browser.name}</code> : <span>None found</span>}
                    </div>
                  )}
                </>
              )}
              {health.data?.browser === null && health.data.browserSetTo && (
                <p className="st-artifact-note">
                  Slate is set to use <code>{health.data.browserSetTo}</code>, and no program is there. Correct <code>SLATE_BROWSER</code>, or <code>browser</code> in slate’s <code>config.json</code>, or remove it to use Chrome.
                </p>
              )}
              {health.data?.browser === null && !health.data.browserSetTo && (
                <p className="st-artifact-note">
                  Install Chrome, or another Chromium browser, so that agents can see the pages they make and artifacts can be saved as PDFs. One in an unusual place is set with <code>SLATE_BROWSER</code>, or <code>browser</code> in slate’s <code>config.json</code>.
                </p>
              )}
              {health.error && <p role="alert">The server is not answering.</p>}
            </div>
            <h2>Quick links</h2>
            {(["agents", "shortcuts"] as const).map((id) => (
              <button key={id} type="button" className="st-pref-link" onClick={() => onTab(id)}>
                {sections.find((s) => s.id === id)!.label}
                <ChevronRight aria-hidden />
              </button>
            ))}
          </>
        )}
      </div>
    </PageSurface>
  );
}
