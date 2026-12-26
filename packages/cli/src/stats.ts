import type { Stats, StatsCard, StatsGroup, StatsSpan, WorkspaceWithCounts } from "@slate/core";
import { duration } from "@slate/core/duration";
import { PROJECT_HINT, byNameOrId, contextProject } from "./client.js";
import { api } from "./http.js";

/** Items named under a figure; `--json` has them all. */
const NAMED = 5;
const TAGS = 10;

/** `slate stats`: how a project is going, or several together, with the figures the Statistics page shows. */
export async function showStats(port: number, cwd: string, options: { project?: string; workspace?: string; allProjects?: boolean; json?: boolean }): Promise<string[]> {
  const { project: named, workspace, allProjects, json } = options;
  let where = "every project";
  let route = "/stats";
  if (workspace !== undefined) {
    const found = byNameOrId(await api<WorkspaceWithCounts[]>(port, "GET", "/workspaces"), workspace, "workspace");
    where = `the projects of ${found.name}`;
    route += `?workspaceId=${encodeURIComponent(found.id)}`;
  } else if (!allProjects) {
    const project = await contextProject(port, cwd, named, `${PROJECT_HINT}, or see all with --all-projects`);
    where = `${project.name} (${project.key})`;
    route = `/projects/${encodeURIComponent(project.id)}/stats`;
  }
  const stats = await api<Stats>(port, "GET", route);
  return json ? [JSON.stringify(stats)] : [`${where}: ${stats.open.length} open, ${stats.done} done`, ...(stats.open.length + stats.done === 0 ? [] : told(stats))];
}

function told(s: Stats): string[] {
  const card = (id: string) => s.cards[id]!;
  const line = (c: StatsCard, more = "") => `    ${(c.key ?? c.id).padEnd(9)} ${c.title}  [${c.statusLabel}${more}]`;
  const list = (title: string, ids: string[], more: (c: StatsCard) => string = () => "") =>
    ids.length === 0 ? [] : [`  ${title}: ${ids.length}`, ...ids.slice(0, NAMED).map((id) => line(card(id), more(card(id)))), ...(ids.length > NAMED ? [`    and ${ids.length - NAMED} more`] : [])];
  const since = (iso: string) => duration(Date.parse(s.at) - Date.parse(iso));
  const table = (title: string, rows: [string, string | number][]) => {
    const width = Math.max(...rows.map(([name]) => name.length));
    return rows.length === 0 ? [] : ["", title, ...rows.map(([name, n]) => `  ${name.padEnd(width)}  ${n}`)];
  };
  const groups = (list: StatsGroup[], none = "") => list.map((g): [string, number] => [g.name ?? none, g.items.length]);
  const span = (t: StatsSpan | null) => (t ? `${duration(t.median)} at the median, 9 in 10 within ${duration(t.slow)} (${t.items.length === 1 ? "1 item" : `${t.items.length} items`})` : "not known yet");

  const now = [
    ...list("ready to check", s.review),
    ...list(`in motion and not touched for ${s.staleDays} days`, s.stuck, (c) => `, ${since(c.touchedAt)}`),
    ...list("blocked", s.blocked),
    ...(s.waitedFor.length === 0 ? [] : ["  what the most wait for:", ...s.waitedFor.map((w) => line(card(w.id), `, ${w.items.length} ${w.items.length === 1 ? "waits" : "wait"} for it`))]),
    ...list(`open and not touched for ${s.staleDays} days`, s.stale, (c) => `, ${since(c.touchedAt)}`),
  ];
  return [
    ...(now.length ? now : ["  nothing waits to be checked, is blocked or lies untouched"]),
    ...(s.weeks.length === 0
      ? []
      : ["", "week of      made  finished  open at its end", ...s.weeks.map((w, i) => `${w.start}  ${String(w.made.length).padStart(5)}  ${String(w.finished.length).padStart(8)}  ${String(w.open).padStart(4)}${i === s.weeks.length - 1 ? "  so far" : ""}`)]),
    ...table("time, of the items finished in the last 12 weeks", [["made to done", span(s.createdToDone)], ["started to done", span(s.startedToDone)]]),
    ...(s.stays ? table("time in each column, of the items that left it in the last 12 weeks", s.stays.map((c) => [c.label, span(c.time)])) : []),
    ...(s.movesSince ? [`  Times in columns and from the start count only what was recorded, which slate does since ${day(s.movesSince)}.`] : []),
    ...(s.open.length === 0
      ? []
      : [
          ...table("open, by age", groups(s.ages)),
          ...table("open, by column", groups(s.columns)),
          ...table("open, by priority", groups(s.priorities)),
          ...(s.milestones ? table("open, by milestone", groups(s.milestones, "none")) : []),
          ...table(s.tags.length > TAGS ? `open, by tag (the first ${TAGS} of ${s.tags.length})` : "open, by tag", groups(s.tags.slice(0, TAGS))),
        ]),
    ...table("projects: open, ready to check, untouched, blocked, finished in 28 days", s.projects.map((p) => [`${(p.key ?? "").padEnd(5)} ${p.name}`, [p.open, p.review, p.stale, p.blocked, p.finished].map((l) => String(l.length).padStart(4)).join("")])),
  ];
}

/** The local day of a time, as YYYY-MM-DD. */
function day(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
