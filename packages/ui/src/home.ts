import type { Overview, OverviewProject, OverviewWorkspace } from "./api";

export interface ProjectLine {
  project: OverviewProject;
  workspace: OverviewWorkspace;
  inMotion: number;
  toTest: number;
  blocked: number;
  questions: number;
  done: number;
  total: number;
}

const line = (workspace: OverviewWorkspace, project: OverviewProject): ProjectLine => {
  const { backlog, active, review, done } = project.counts;
  return {
    project,
    workspace,
    inMotion: active,
    toTest: review,
    blocked: project.blocked,
    questions: project.waitingQuestions,
    done,
    total: backlog + active + review + done,
  };
};

/** What a project asks of you: things to check, questions and blockers count most, then work in motion. */
const urgency = (l: ProjectLine) => l.toTest + l.questions + l.blocked;
export const byBusiest = (a: ProjectLine, b: ProjectLine) =>
  urgency(b) - urgency(a) || b.inMotion - a.inMotion || b.total - b.done - (a.total - a.done) || a.project.name.localeCompare(b.project.name);

/** Most recently changed first. */
export const byRecent = (a: ProjectLine, b: ProjectLine) =>
  b.project.lastActivity.localeCompare(a.project.lastActivity) || a.project.name.localeCompare(b.project.name);

export const byName = (a: ProjectLine, b: ProjectLine) =>
  a.project.name.localeCompare(b.project.name, undefined, {
    sensitivity: "base",
  });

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
  return new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Home's projects: every visible (non-archived) project of the workspaces given, or of one of them. */
export interface Directory {
  /** The workspaces shown: every one, or the one in scope. */
  workspaces: OverviewWorkspace[];
  lines: ProjectLine[];
  archived: number;
  /** Shown workspaces that hold no projects yet. */
  bare: OverviewWorkspace[];
}

/** The lines of `scope` (a workspace id), or of every workspace when scope is null or names none of them. */
export function directory(workspaces: OverviewWorkspace[], scope: string | null = null): Directory {
  const one = scope ? workspaces.find((w) => w.id === scope) : undefined;
  const shown = one ? [one] : workspaces;
  const lines = shown.flatMap((w) => w.projects.filter((p) => !p.archived).map((p) => line(w, p)));
  return {
    workspaces: shown,
    lines,
    archived: shown.reduce((n, w) => n + w.projects.filter((p) => p.archived).length, 0),
    bare: shown.filter((w) => w.projects.length === 0),
  };
}

export const HOME_TABS = ["All", "Needs you", "In motion", "Completed"] as const;
export type HomeTab = (typeof HOME_TABS)[number];
export const inTab: Record<HomeTab, (l: ProjectLine) => boolean> = {
  All: () => true,
  "Needs you": (l) => urgency(l) > 0,
  "In motion": (l) => l.inMotion > 0,
  Completed: (l) => l.total > 0 && l.done === l.total,
};

export const HOME_ORDERS = ["Recent activity", "Most waiting", "Project name"] as const;
export type HomeOrder = (typeof HOME_ORDERS)[number];
export const order: Record<HomeOrder, (a: ProjectLine, b: ProjectLine) => number> = {
  "Recent activity": byRecent,
  "Most waiting": byBusiest,
  "Project name": byName,
};

/** Every word of the query is in the project's name, key or workspace. */
export function findsProject(l: ProjectLine, q: string): boolean {
  const text = [l.project.name, l.project.key ?? "", l.workspace.name].join(" ").toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => text.includes(w));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "6 projects across 3 workspaces · 4 items to check · 7 blocked"; one workspace leaves out the "across". */
export function directoryLine(d: Directory): string {
  const check = d.lines.reduce((n, l) => n + l.toTest, 0);
  const blocked = d.lines.reduce((n, l) => n + l.blocked, 0);
  const across = d.workspaces.length > 1 ? ` across ${plural(d.workspaces.length, "workspace")}` : "";
  return [`${plural(d.lines.length, "project")}${across}`, `${plural(check, "item")} to check`, `${blocked} blocked`].join(" · ");
}

/** What a project's line says under its name: the next item, or why there is none. */
export function nextLine(l: ProjectLine): string {
  if (l.project.next) return l.project.next.title;
  if (l.total === 0) return "No items yet";
  if (l.done === l.total) return "All items complete";
  return "Waiting on dependencies";
}

/** The open questions to the user in every project that is not archived. */
export const questionsWaiting = (overview: Overview | undefined) =>
  (overview?.workspaces ?? []).flatMap((w) => w.projects).reduce((n, p) => n + (p.archived ? 0 : p.waitingQuestions), 0);

/** "2 questions waiting for you", or nothing. */
export const waitingLine = (n: number) => (n > 0 ? `${plural(n, "question")} waiting for you` : "");

/** Overview minus the personal space, which Home shows on its own. */
export const userWorkspaces = (overview: Overview) => overview.workspaces.filter((w) => !w.personal);
