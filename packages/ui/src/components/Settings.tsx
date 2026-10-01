import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type ProjectDetail, type Status, type StatusInput, type WorkspaceWithCounts, api } from "../api";
import { keys } from "../queries";
import { ConnectAgent } from "./ConnectAgent";
import { MilestonesEditor } from "./MilestonesEditor";
import { ProjectSettings } from "./ProjectSettings";
import styles from "./Settings.module.css";
import { StatusesEditor } from "./StatusesEditor";
import { WorkspaceSettings } from "./WorkspaceSettings";

interface Props {
  workspaces: WorkspaceWithCounts[];
  workspaceId: string | null;
  project: ProjectDetail | null;
  onWorkspace: (id: string) => void;
  onProjectDeleted: () => void;
}

function uptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  return `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h`;
}

const signature = (statuses: Status[]) => statuses.map((s) => `${s.key}:${s.label}:${s.kind}:${s.isDefault}`).join("|");

export function Settings({ workspaces, workspaceId, project, onWorkspace, onProjectDeleted }: Props) {
  const qc = useQueryClient();
  const [scope, setScope] = useState<"project" | "workspace">(project ? "project" : "workspace");
  const workspace = workspaces.find((w) => w.id === workspaceId);
  const wsStatuses = useQuery({ queryKey: keys.workspaceStatuses(workspaceId ?? ""), queryFn: () => api.workspaceStatuses(workspaceId!), enabled: !!workspaceId });
  const health = useQuery({ queryKey: keys.health, queryFn: api.health, refetchInterval: 30_000 });

  const refresh = () => qc.invalidateQueries({ predicate: (q) => ["project", "board", "statuses", "item"].includes(String(q.queryKey[0])) });
  const saveStatuses = async (statuses: StatusInput[], remap?: Record<string, string>) => {
    if (scope === "project" && project) await api.setProjectStatuses(project.id, statuses, remap);
    else if (workspaceId) await api.setWorkspaceStatuses(workspaceId, statuses, remap);
    await refresh();
  };
  const projectScope = scope === "project" && project;
  const statuses = projectScope ? project.statuses : wsStatuses.data;

  return (
    <div className={styles.settings}>
      {(project || workspace) && (
        <section className={styles.section}>
          <div className={styles.sectionHead}>
            <h2 className={styles.heading}>Statuses</h2>
            <div className={styles.segmented} role="tablist" aria-label="Statuses scope">
              {project && (
                <button type="button" role="tab" aria-selected={scope === "project"} onClick={() => setScope("project")}>
                  {project.name}
                </button>
              )}
              {workspace && (
                <button type="button" role="tab" aria-selected={scope === "workspace"} onClick={() => setScope("workspace")}>
                  Workspace {workspace.name}
                </button>
              )}
            </div>
          </div>
          {projectScope && project.inheritsStatuses ? (
            <div className={styles.inline}>
              <p className="caption">This project uses the workspace statuses.</p>
              <button type="button" className="btn" onClick={() => void saveStatuses(project.statuses)}>
                Override for this project
              </button>
            </div>
          ) : (
            statuses && (
              <>
                <StatusesEditor key={`${scope}:${signature(statuses)}`} statuses={statuses} onSave={saveStatuses} />
                {projectScope && (
                  <button type="button" className={`btn btn-link ${styles.revert}`} onClick={() => void saveStatuses([])}>
                    Use the workspace statuses instead
                  </button>
                )}
              </>
            )
          )}
        </section>
      )}

      {project && (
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
      )}

      {project && (
        <section className={styles.section}>
          <h2 className={styles.heading}>Project</h2>
          <ProjectSettings project={project} onDeleted={onProjectDeleted} />
        </section>
      )}

      <section className={styles.section}>
        <h2 className={styles.heading}>Workspaces</h2>
        {workspaces.length === 0 && <p className="caption">No workspaces yet. Create one for a directory that holds your repositories.</p>}
        <WorkspaceSettings workspaces={workspaces} currentId={workspaceId} onSelect={onWorkspace} />
      </section>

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

      <section className={styles.section}>
        <h2 className={styles.heading}>Connect an agent</h2>
        <p className="caption">Register roadboard with Claude Code at user scope, so agents can read and move items from any project.</p>
        <ConnectAgent />
      </section>
    </div>
  );
}
