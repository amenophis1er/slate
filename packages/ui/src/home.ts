import type { OverviewProject, OverviewWorkspace } from "./api";

export interface ProjectLine {
  project: OverviewProject;
  inMotion: number;
  toTest: number;
  blocked: number;
  done: number;
  total: number;
}

export interface WorkspaceSummary {
  workspace: OverviewWorkspace;
  lines: ProjectLine[];
  archived: number;
  inMotion: number;
  blocked: number;
}

/** A workspace's visible (non-archived) projects as Home rows, with the totals for its summary line. */
export function summarize(workspace: OverviewWorkspace): WorkspaceSummary {
  const lines = workspace.projects
    .filter((p) => !p.archived)
    .map((project) => {
      const { backlog, active, review, done } = project.counts;
      return { project, inMotion: active, toTest: review, blocked: project.blocked, done, total: backlog + active + review + done };
    });
  return {
    workspace,
    lines,
    archived: workspace.projects.length - lines.length,
    inMotion: lines.reduce((n, l) => n + l.inMotion, 0),
    blocked: lines.reduce((n, l) => n + l.blocked, 0),
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "4 projects · 7 in motion · 3 blocked" */
export function summaryLine(s: WorkspaceSummary): string {
  return [plural(s.lines.length, "project"), `${s.inMotion} in motion`, `${s.blocked} blocked`].join(" · ");
}
