import type { Overview, OverviewProject, OverviewWorkspace } from "./api";

export interface ProjectLine {
  project: OverviewProject;
  workspace: OverviewWorkspace;
  inMotion: number;
  toTest: number;
  blocked: number;
  done: number;
  total: number;
}

export interface WorkspaceSummary {
  workspace: OverviewWorkspace;
  /** Projects with items, busiest first. */
  lines: ProjectLine[];
  /** Projects with no items yet, folded into one line on Home. */
  empty: ProjectLine[];
  archived: number;
  inMotion: number;
  blocked: number;
}

const line = (workspace: OverviewWorkspace, project: OverviewProject): ProjectLine => {
  const { backlog, active, review, done } = project.counts;
  return { project, workspace, inMotion: active, toTest: review, blocked: project.blocked, done, total: backlog + active + review + done };
};

/** What a project asks of you: things to check and blockers count most, then work in motion. */
const urgency = (l: ProjectLine) => l.toTest + l.blocked;
export const byBusiest = (a: ProjectLine, b: ProjectLine) =>
  urgency(b) - urgency(a) || b.inMotion - a.inMotion || b.total - b.done - (a.total - a.done) || a.project.name.localeCompare(b.project.name);

/** Most recently changed first: the order of the project cards. */
export const byRecent = (a: ProjectLine, b: ProjectLine) =>
  b.project.lastActivity.localeCompare(a.project.lastActivity) || a.project.name.localeCompare(b.project.name);

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", "3 weeks ago", then the date. */
export function since(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 56) return `${Math.floor(days / 7)} weeks ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** A workspace's visible (non-archived) projects as Home cards, with the totals for its summary line. */
export function summarize(workspace: OverviewWorkspace): WorkspaceSummary {
  const visible = workspace.projects.filter((p) => !p.archived).map((p) => line(workspace, p));
  const lines = visible.filter((l) => l.total > 0).sort(byBusiest);
  return {
    workspace,
    lines,
    empty: visible.filter((l) => l.total === 0),
    archived: workspace.projects.length - visible.length,
    inMotion: lines.reduce((n, l) => n + l.inMotion, 0),
    blocked: lines.reduce((n, l) => n + l.blocked, 0),
  };
}

/** Projects with something to check or something blocked, across every workspace, most waiting first. */
export function needsYou(overview: Overview): ProjectLine[] {
  return overview.workspaces
    .flatMap((w) => summarize(w).lines)
    .filter((l) => urgency(l) > 0)
    .sort(byBusiest);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "4 projects · 7 in motion · 3 blocked" */
export function summaryLine(s: WorkspaceSummary): string {
  return [plural(s.lines.length + s.empty.length, "project"), `${s.inMotion} in motion`, `${s.blocked} blocked`].join(" · ");
}

/** "29 items ready for you to check and 12 blocked, in 4 projects." */
export function needsYouLine(lines: ProjectLine[]): string {
  if (lines.length === 0) return "Nothing is waiting for you to check, and nothing is blocked.";
  const check = lines.reduce((n, l) => n + l.toTest, 0);
  const blocked = lines.reduce((n, l) => n + l.blocked, 0);
  const parts = [check > 0 && `${plural(check, "item")} ready for you to check`, blocked > 0 && (check > 0 ? `${blocked} blocked` : `${plural(blocked, "item")} blocked`)];
  return `${parts.filter(Boolean).join(" and ")}, in ${plural(lines.length, "project")}.`;
}
