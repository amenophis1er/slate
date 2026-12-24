import type { Overview, OverviewProject } from "./api";

/** A pinned project as the sidebar shows it. */
export interface Pin {
  id: string;
  name: string;
  key: string | null;
  workspace: string;
  inMotion: number;
  openIssues: number;
}

const shown = (o: Overview): OverviewProject[] =>
  o.workspaces
    .flatMap((w) => w.projects)
    .filter((p) => p.pinned !== null && !p.archived)
    .sort((a, b) => a.pinned! - b.pinned!);

/** The user's pinned projects in their order, every workspace's in one list; archived ones are left out. */
export function pinList(overview: Overview | undefined): Pin[] {
  if (!overview) return [];
  const workspace = new Map(overview.workspaces.map((w) => [w.id, w.name]));
  return shown(overview).map((p) => ({ id: p.id, name: p.name, key: p.key, workspace: workspace.get(p.workspaceId) ?? "", inMotion: p.counts.active, openIssues: p.openIssues }));
}

/** The overview as it will be once the server has pinned (`true`: at the end), placed (a number) or unpinned the project. */
export function withPin(overview: Overview, id: string, pinned: boolean | number): Overview {
  const order = shown(overview).map((p) => p.id);
  const was = order.indexOf(id);
  if (pinned === true && was >= 0) return overview;
  if (was >= 0) order.splice(was, 1);
  if (pinned !== false) order.splice(pinned === true ? order.length : pinned - 1, 0, id);
  const place = new Map(order.map((p, i) => [p, i + 1]));
  return {
    ...overview,
    workspaces: overview.workspaces.map((w) => ({
      ...w,
      projects: w.projects.map((p) => (p.id === id || (p.pinned !== null && !p.archived) ? { ...p, pinned: place.get(p.id) ?? null } : p)),
    })),
  };
}

const count = (n: number, one: string) => (n > 0 ? [`${n} ${one}${n === 1 || one.startsWith("in ") ? "" : "s"}`] : []);

/** "2 in motion, 1 open issue", or nothing when there is neither. */
export const pinWork = (p: Pin): string => [...count(p.inMotion, "in motion"), ...count(p.openIssues, "open issue")].join(", ");
