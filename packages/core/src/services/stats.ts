import { statsSchema } from "../schemas.js";
import type { StatsInput, StatusKind } from "../schemas.js";
import type { ProjectStats, StatsCard, StatsGroup, StatsSpan, StatsWaiting, StatsWeek, Stats } from "../types.js";
import { itemKey } from "../keys.js";
import { type Ctx, parse } from "./context.js";
import { type ProjectRow, effectiveStatuses, projectRow, workspaceRow } from "./rows.js";

/** An open item nobody has touched for this many days is stale. */
export const STALE_DAYS = 14;
/** The weeks looked back on, this one included. */
export const STATS_WEEKS = 12;
/** The items named as those the most others wait for. */
const WAITED_FOR = 5;
const DAY = 86_400_000;
const PRIORITIES = ["None", "Low", "Medium", "High"];

interface CardRow {
  id: string;
  number: number;
  project_id: string;
  title: string;
  status: string;
  sort_key: string;
  milestone: string | null;
  priority: number;
  tags: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  said: string | null;
  reviewed: string | null;
  settled: string | null;
  attached: string | null;
}
interface MoveRow {
  item_id: string;
  from_key: string | null;
  to_key: string;
  to_kind: StatusKind;
  at: string;
}
interface Card extends StatsCard {
  /** Its place on the board, for lists that keep the board's order. */
  place: [number, string];
}

/** The local Monday 00:00 on or before `at`, moved by `weeks`: weeks are the user's own, whatever the clock's zone does meanwhile. */
function monday(at: number, weeks = 0): Date {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7) + weeks * 7);
}

/** The median and what nine in ten stay within, in milliseconds, of the times given with the item each is of. */
function spanOf(times: { id: string; ms: number }[]): StatsSpan | null {
  if (times.length === 0) return null;
  const sorted = [...times].sort((a, b) => a.ms - b.ms);
  const at = (i: number) => sorted[i]!.ms;
  const half = Math.floor(sorted.length / 2);
  return {
    median: sorted.length % 2 ? at(half) : Math.round((at(half - 1) + at(half)) / 2),
    slow: at(Math.ceil(sorted.length * 0.9) - 1),
    // The slowest first: they are what a look at them is for.
    items: sorted.map((t) => t.id).reverse(),
    times: sorted.map((t) => t.ms).reverse(),
  };
}

function groupBy(cards: Card[], keys: (card: Card) => (string | null)[]): StatsGroup[] {
  const groups = new Map<string | null, string[]>();
  for (const card of cards) for (const key of keys(card)) groups.set(key, [...(groups.get(key) ?? []), card.id]);
  return [...groups].map(([name, items]) => ({ name, items }));
}
const most = (a: StatsGroup, b: StatsGroup) => b.items.length - a.items.length || (a.name ?? "").localeCompare(b.name ?? "");

export function createStatsService(ctx: Ctx) {
  const { store } = ctx;
  const db = store.db;

  /**
   * How a project is going, or with no project the user's projects together (those of one workspace, with
   * `workspaceId`): archived ones and the personal space are left out. Each figure is the ids of the items behind it,
   * and `cards` says what those are. Nothing is estimated: a time that was not recorded is left out, so a figure that
   * rests on moves counts only the items whose moves are all known.
   */
  return function stats(input: StatsInput = {}): Stats {
    const { projectId, workspaceId } = parse(statsSchema, input);
    if (workspaceId) workspaceRow(store, workspaceId);
    const projects = projectId
      ? [projectRow(store, projectId)]
      : (db
          .prepare(`SELECT * FROM projects WHERE archived = 0 AND personal = 0 ${workspaceId ? "AND workspace_id = ?" : ""} ORDER BY name, id`)
          .all(...(workspaceId ? [workspaceId] : [])) as unknown as ProjectRow[]);
    const now = Date.parse(ctx.now());
    const moves = new Map<string, MoveRow[]>();
    const cards = new Map<string, Card>();
    /** Per project, the kind and the place of each of its columns. */
    const columns = new Map(projects.map((p) => [p.id, effectiveStatuses(store, p.id)]));

    for (const project of projects) {
      const statuses = columns.get(project.id)!;
      const rows = db
        .prepare(
          `SELECT i.id, i.number, i.project_id, i.title, i.status, i.sort_key, i.milestone, i.priority, i.tags, i.created_at, i.updated_at, i.completed_at,
             (SELECT max(max(m.created_at, coalesce(m.resolved_at, ''))) FROM messages m WHERE m.item_id = i.id) AS said,
             (SELECT max(coalesce(r.filed_at, r.created_at)) FROM reviews r WHERE r.item_id = i.id) AS reviewed,
             (SELECT max(f.settled_at) FROM findings f JOIN reviews r ON r.id = f.review_id WHERE r.item_id = i.id) AS settled,
             (SELECT max(a.created_at) FROM refs a WHERE a.item_id = i.id) AS attached
           FROM items i WHERE i.project_id = ?`,
        )
        .all(project.id) as unknown as CardRow[];
      for (const row of rows) {
        const at = statuses.findIndex((s) => s.key === row.status);
        const status = statuses[at];
        if (!status) continue;
        cards.set(row.id, {
          id: row.id,
          key: itemKey(project.key, row.number),
          projectId: project.id,
          title: row.title,
          status: row.status,
          statusLabel: status.label,
          kind: status.kind,
          milestone: row.milestone,
          priority: row.priority,
          tags: JSON.parse(row.tags) as string[],
          createdAt: row.created_at,
          // What is said about it in its thread or a review, and what is attached to it, is work on it as well.
          touchedAt: [row.updated_at, row.said, row.reviewed, row.settled, row.attached].filter((t) => t !== null).sort().at(-1)!,
          completedAt: row.completed_at,
          place: [at, row.sort_key],
        });
      }
      for (const move of db.prepare("SELECT item_id, from_key, to_key, to_kind, at FROM item_moves WHERE project_id = ? ORDER BY id").all(project.id) as unknown as MoveRow[]) {
        const list = moves.get(move.item_id);
        if (list) list.push(move);
        else moves.set(move.item_id, [move]);
      }
    }

    const all = [...cards.values()];
    const boardOrder = (a: Card, b: Card) => a.place[0] - b.place[0] || (a.place[1] < b.place[1] ? -1 : 1);
    const open = all.filter((c) => c.kind !== "done").sort(boardOrder);
    const ids = (list: Card[]) => list.map((c) => c.id);
    const oldest = (field: "createdAt" | "touchedAt") => (a: Card, b: Card) => a[field].localeCompare(b[field]);
    const age = (c: Card) => now - Date.parse(c.createdAt);
    const stale = open.filter((c) => now - Date.parse(c.touchedAt) >= STALE_DAYS * DAY).sort(oldest("touchedAt"));

    // Who waits for whom, over every project: a blocker may be in another one.
    const waits = db
      .prepare("SELECT l.from_id, l.to_id FROM item_links l JOIN items b ON b.id = l.from_id JOIN items i ON i.id = l.to_id WHERE l.kind = 'blocks' AND b.completed_at IS NULL AND i.completed_at IS NULL")
      .all() as { from_id: string; to_id: string }[];
    const blocks = new Map<string, string[]>();
    for (const w of waits) blocks.set(w.from_id, [...(blocks.get(w.from_id) ?? []), w.to_id]);
    const blockedIds = new Set(waits.map((w) => w.to_id));
    const blocked = open.filter((c) => blockedIds.has(c.id));

    const waitedFor: StatsWaiting[] = [...blocks.keys()]
      .map((id) => {
        const seen = new Set([id]);
        const queue = [id];
        for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
          for (const to of blocks.get(next) ?? []) {
            if (seen.has(to)) continue;
            seen.add(to);
            queue.push(to);
          }
        }
        seen.delete(id);
        return { id, items: ids(blocked.filter((c) => seen.has(c.id))) };
      })
      .filter((w) => w.items.length > 0)
      .sort((a, b) => b.items.length - a.items.length || (a.id < b.id ? -1 : 1))
      .slice(0, WAITED_FOR);

    /** Finished after it was made: one that was put on the board when it was done already says nothing of how long it took. */
    const worked = all.filter((c) => c.kind === "done" && c.completedAt !== null && c.completedAt > c.createdAt);
    const first = monday(now, 1 - STATS_WEEKS).getTime();
    const recent = worked.filter((c) => Date.parse(c.completedAt!) >= first);
    const took = (c: Card, from: string) => ({ id: c.id, ms: Date.parse(c.completedAt!) - Date.parse(from) });
    const started = recent.flatMap((c) => {
      const list = moves.get(c.id);
      // Without its first record it may have been started before moves were recorded.
      if (!list || list[0]!.from_key !== null) return [];
      const start = list.find((m) => m.to_kind === "active");
      return start && start.at < c.completedAt! ? [took(c, start.at)] : [];
    });

    const earliest = all.reduce((min, c) => Math.min(min, Date.parse(c.createdAt), c.completedAt ? Date.parse(c.completedAt) : Infinity), Infinity);
    const weeks: StatsWeek[] = [];
    for (let back = STATS_WEEKS - 1; back >= 0; back--) {
      const start = monday(now, -back);
      const end = monday(now, 1 - back).getTime();
      // A project's weeks begin with its first item, not with a row of zeros from before there was one.
      if (end <= earliest) continue;
      const inWeek = (iso: string) => Date.parse(iso) >= start.getTime() && Date.parse(iso) < end;
      weeks.push({
        start: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`,
        made: ids(all.filter((c) => inWeek(c.createdAt))),
        finished: ids(all.filter((c) => c.completedAt !== null && inWeek(c.completedAt))),
        open: all.filter((c) => Date.parse(c.createdAt) < end && (c.completedAt === null || Date.parse(c.completedAt) >= end)).length,
      });
    }

    const bands: [string, number][] = [["Under a week", 7], ["1 to 2 weeks", 14], ["2 to 4 weeks", 28], ["1 to 3 months", 91], ["Over 3 months", Infinity]];
    const byAge = [...open].sort(oldest("createdAt"));
    const ages = bands.map(([name, to], i) => ({ name, items: ids(byAge.filter((c) => age(c) < to * DAY && age(c) >= (i ? bands[i - 1]![1] : -Infinity) * DAY)) }));

    /** How long items stayed in each column they left in these weeks: only stays of which both ends were recorded. */
    const stays = projectId
      ? columns.get(projects[0]!.id)!.filter((s) => s.kind !== "done").map((s) => {
          const over: { id: string; ms: number }[] = [];
          for (const [id, list] of moves) {
            if (!cards.has(id)) continue;
            let ms = 0;
            let left = false;
            list.forEach((m, i) => {
              const next = list[i + 1];
              if (m.to_key !== s.key || !next || next.from_key !== s.key || Date.parse(next.at) < first) return;
              ms += Math.max(0, Date.parse(next.at) - Date.parse(m.at));
              left = true;
            });
            if (left) over.push({ id, ms });
          }
          return { key: s.key, label: s.label, time: spanOf(over) };
        })
      : null;

    const priorities = groupBy(open, (c) => [PRIORITIES[c.priority]!]).sort((a, b) => PRIORITIES.indexOf(b.name!) - PRIORITIES.indexOf(a.name!));
    const since = (db.prepare("SELECT min(at) AS at FROM item_moves").get() as { at: string | null }).at;
    const each: ProjectStats[] = projectId
      ? []
      : projects.map((p) => {
          const mine = (list: Card[]) => ids(list.filter((c) => c.projectId === p.id));
          return {
            id: p.id,
            key: p.key,
            name: p.name,
            open: mine(open),
            review: mine(open.filter((c) => c.kind === "review")),
            stale: mine(stale),
            blocked: mine(blocked),
            finished: mine(all.filter((c) => c.completedAt !== null && now - Date.parse(c.completedAt) < 28 * DAY)),
          };
        });

    const result = {
      at: new Date(now).toISOString(),
      staleDays: STALE_DAYS,
      movesSince: since,
      open: ids(open),
      done: all.length - open.length,
      review: ids(open.filter((c) => c.kind === "review")),
      stuck: ids(stale.filter((c) => c.kind === "active")),
      stale: ids(stale),
      blocked: ids(blocked),
      waitedFor,
      weeks,
      createdToDone: spanOf(recent.map((c) => took(c, c.createdAt))),
      startedToDone: spanOf(started),
      ages,
      // Two projects' columns are not the same ones, even by the same name: together they are told apart by what they are for.
      columns: projectId
        ? columns.get(projects[0]!.id)!.filter((s) => s.kind !== "done").map((s) => ({ name: s.label, items: ids(open.filter((c) => c.status === s.key)) }))
        : (["backlog", "active", "review"] as const).map((k) => ({ name: { backlog: "Not started", active: "In motion", review: "Ready to check" }[k], items: ids(open.filter((c) => c.kind === k)) })),
      priorities,
      milestones: projectId ? milestonesOf(projects[0]!, open) : null,
      tags: groupBy(open, (c) => [...new Set(c.tags)]).sort(most),
      stays,
      projects: each,
    };
    // Every item some figure names, once. A blocker may be of a project that was not asked for.
    const named = new Set([...ids(open), ...waitedFor.map((w) => w.id), ...weeks.flatMap((w) => [...w.made, ...w.finished]), ...each.flatMap((p) => p.finished), ...(result.createdToDone?.items ?? []), ...(stays ?? []).flatMap((s) => s.time?.items ?? [])]);
    const out: Record<string, StatsCard> = {};
    for (const id of named) {
      const card = cards.get(id) ?? elsewhere(id);
      if (!card) continue;
      const { place: _, ...told } = card;
      out[id] = told;
    }
    return { ...result, cards: out };
  };

  /** Open items per milestone, in the project's order; those with none come last. */
  function milestonesOf(project: ProjectRow, open: Card[]): StatsGroup[] {
    const order = JSON.parse(project.milestones) as string[];
    const rank = (name: string | null) => (name === null ? Infinity : order.indexOf(name) < 0 ? order.length : order.indexOf(name));
    return groupBy(open, (c) => [c.milestone]).sort((a, b) => (rank(a.name) === rank(b.name) ? 0 : rank(a.name) - rank(b.name)));
  }

  /** An item of a project that was not asked for, which others wait for. */
  function elsewhere(id: string): Card | null {
    const row = db.prepare("SELECT i.*, NULL AS said, NULL AS reviewed, NULL AS settled, NULL AS attached, p.key AS project_key FROM items i JOIN projects p ON p.id = i.project_id WHERE i.id = ?").get(id) as (CardRow & { project_key: string | null }) | undefined;
    const status = row && effectiveStatuses(store, row.project_id).find((s) => s.key === row.status);
    if (!row || !status) return null;
    return {
      id: row.id, key: itemKey(row.project_key, row.number), projectId: row.project_id, title: row.title, status: row.status, statusLabel: status.label, kind: status.kind, milestone: row.milestone,
      priority: row.priority, tags: JSON.parse(row.tags) as string[], createdAt: row.created_at, touchedAt: row.updated_at, completedAt: row.completed_at, place: [0, row.sort_key],
    };
  }
}
