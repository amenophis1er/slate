import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ProjectDetail, type Status, type StatusInput, type WorkspaceWithCounts, api } from "../api";
import { keys } from "../queries";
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
  onWorkspace: (id: string) => void;
  onProjectDeleted: () => void;
  /** The tab on show, from the address; null for the first one. */
  tab: string | null;
  onTab: (tab: string) => void;
}

export type SettingsTab = "project" | "workspace" | "agents" | "shortcuts" | "about";

function uptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  return `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h`;
}

const signature = (statuses: Status[]) => statuses.map((s) => `${s.key}:${s.label}:${s.kind}:${s.isDefault}`).join("|");

export function Settings({ workspaces, workspaceId, project, onWorkspace, onProjectDeleted, tab, onTab }: Props) {
  const qc = useQueryClient();
  const workspace = workspaces.find((w) => w.id === workspaceId);
  const tabs: [SettingsTab, string][] = [
    ...(project ? [["project", `Project ${project.name}`] as [SettingsTab, string]] : []),
    ["workspace", workspace ? `Workspace ${workspace.name}` : "Workspaces"],
    ["agents", "Agents"],
    ["shortcuts", "Shortcuts"],
    ["about", "About"],
  ];
  const current: SettingsTab = tabs.find(([k]) => k === tab)?.[0] ?? tabs[0]![0];
  const wsStatuses = useQuery({ queryKey: keys.workspaceStatuses(workspaceId ?? ""), queryFn: () => api.workspaceStatuses(workspaceId!), enabled: !!workspaceId && current === "workspace" });
  const health = useQuery({ queryKey: keys.health, queryFn: api.health, refetchInterval: 30_000 });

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
    <div className={styles.page}>
      <nav className={styles.tabs} role="tablist" aria-label="Settings">
        {tabs.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={current === k} className={styles.tab} onClick={() => onTab(k)}>
            {label}
          </button>
        ))}
      </nav>
      <div className={styles.settings} role="tabpanel" aria-label={tabs.find(([k]) => k === current)![1]}>
        {current === "project" && project && (
          <>
            <section className={styles.section}>
              <h2 className={styles.heading}>Statuses</h2>
              {project.inheritsStatuses ? (
                <div className={styles.inline}>
                  <p className="caption">This project uses the workspace statuses.</p>
                  <button type="button" className="btn" onClick={() => void saveProjectStatuses(project.statuses)}>
                    Override for this project
                  </button>
                </div>
              ) : (
                <>
                  <StatusesEditor key={`project:${signature(project.statuses)}`} statuses={project.statuses} onSave={saveProjectStatuses} />
                  <button type="button" className={`btn btn-link ${styles.revert}`} onClick={() => void saveProjectStatuses([])}>
                    Use the workspace statuses instead
                  </button>
                </>
              )}
            </section>
            <section className={styles.section}>
              <h2 className={styles.heading}>Milestones</h2>
              <p className="caption">Order sets the roadmap. Items without a milestone are listed last.</p>
              <MilestonesEditor
                key={project.milestones.join("|")}
                milestones={project.milestones}
                onSave={async (milestones, remap) => {
                  await api.updateProject(project.id, { milestones, ...(remap ? { remap } : {}) });
                  await refresh();
                }}
              />
            </section>
            <section className={styles.section}>
              <h2 className={styles.heading}>Project</h2>
              <ProjectSettings project={project} onDeleted={onProjectDeleted} />
            </section>
          </>
        )}

        {current === "workspace" && (
          <>
            {workspace && wsStatuses.data && (
              <section className={styles.section}>
                <h2 className={styles.heading}>Statuses</h2>
                <p className="caption">Every project in {workspace.name} uses these, unless it overrides them.</p>
                <StatusesEditor key={`workspace:${signature(wsStatuses.data)}`} statuses={wsStatuses.data} onSave={saveWorkspaceStatuses} />
              </section>
            )}
            <section className={styles.section}>
              <h2 className={styles.heading}>Workspaces</h2>
              {workspaces.length === 0 && <p className="caption">No workspaces yet. Create one for a directory that holds your repositories.</p>}
              <WorkspaceSettings workspaces={workspaces} currentId={workspaceId} onSelect={onWorkspace} />
            </section>
          </>
        )}

        {current === "agents" && <AgentsHelp />}
        {current === "shortcuts" && <Shortcuts />}

        {current === "about" && (
          <section className={styles.section}>
            <h2 className={styles.heading}>Service</h2>
            {health.data && (
              <dl className={styles.facts}>
                <dt>Status</dt>
                <dd>
                  <span className={styles.statusDot} /> Running
                </dd>
                <dt>Version</dt>
                <dd className="mono">{health.data.version ?? "unknown"}</dd>
                {health.data.updateAvailable === true && typeof health.data.latestVersion === "string" && (
                  <>
                    <dt>Update</dt>
                    <dd>
                      Update available: <span className="mono">{health.data.latestVersion}</span>
                    </dd>
                  </>
                )}
                <dt>Uptime</dt>
                <dd className="mono">{typeof health.data.uptime === "number" ? uptime(Math.floor(health.data.uptime)) : "unknown"}</dd>
                <dt>Process</dt>
                <dd className="mono">pid {health.data.pid}</dd>
                <dt>Schema</dt>
                <dd className="mono">v{health.data.schemaVersion}</dd>
              </dl>
            )}
            {health.error && <p className={styles.error}>The server is not answering.</p>}
          </section>
        )}
      </div>
    </div>
  );
}
