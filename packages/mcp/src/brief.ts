import type { Item, Overview, Project } from "@slate/core";

/** How much of an item's details a search result shows around the match. */
const SNIPPET_CHARS = 120;

/** The record without the fields that say nothing: null, undefined, false and empty lists. */
export function said<T extends object>(record: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(record).filter(([, v]) => v !== null && v !== undefined && v !== false && !(Array.isArray(v) && v.length === 0)),
  ) as Partial<T>;
}

/** The details around the first match of `query`, on one line; null when the details do not hold it. */
export function snippet(details: string | null, query: string): string | null {
  if (!details) return null;
  // The lowercased query, as the search itself matches it. Not details.toLowerCase().indexOf: lowercasing can change the length (İ), and the index with it.
  const at = details.search(new RegExp(query.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
  if (at < 0) return null;
  const from = Math.max(0, at - Math.floor((SNIPPET_CHARS - Math.min(query.length, SNIPPET_CHARS)) / 2));
  const to = Math.min(details.length, from + SNIPPET_CHARS);
  // By code point at the edges, so a cut never leaves half an emoji.
  const text = details.slice(from, to).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "").replace(/\s+/g, " ").trim();
  return `${from > 0 ? "…" : ""}${text}${to < details.length ? "…" : ""}`;
}

export interface BriefItem {
  /** Its key, or the id when it has none. */
  key?: string;
  id?: string;
  title: string;
  status: string;
  milestone?: string | null;
  priority?: number | null;
  tags?: string[];
  claimedBy?: string | null;
  checklist?: string | null;
  snippet?: string | null;
}

/** A search hit: enough to tell items apart and pick one; get_item has the rest. The snippet only when the title does not show the match. */
export function briefItem(item: Item, query: string): BriefItem {
  return {
    ...(item.key === null ? { id: item.id } : { key: item.key }),
    title: item.title,
    status: item.status,
    ...said({
      milestone: item.milestone,
      priority: item.priority || null,
      tags: item.tags,
      claimedBy: item.claim?.by ?? null,
      checklist: item.checklist ? `${item.checklist.done}/${item.checklist.total}` : null,
      snippet: item.title.toLowerCase().includes(query.toLowerCase()) ? null : snippet(item.details, query),
    }),
  };
}

/** A project in a list: what identifies it, and only the settings that are on. */
export function briefProject(project: Project) {
  return {
    id: project.id,
    key: project.key,
    name: project.name,
    // Without a repository, the path is a folder of slate's own: nothing for an agent to work in.
    ...(project.noRepository ? { noRepository: true } : { path: project.path }),
    workspaceId: project.workspaceId,
    ...said({
      description: project.description,
      milestones: project.milestones,
      archived: project.archived,
      pinned: project.pinned,
      personal: project.personal,
      missing: project.missing,
      gitTransitions: project.gitTransitions,
      artifactCdns: project.artifactCdns,
      archAuto: project.archAuto,
      roadmapFile: project.roadmapFile,
      // Only a run that did not work is news in a list.
      archRun: project.archRun?.state === "generated" ? null : project.archRun,
    }),
  };
}

/** The overview for an agent: per project its counts, blocked items and next item, without its settings (list_projects has them). */
export function briefOverview(overview: Overview) {
  return {
    workspaces: overview.workspaces.map((w) => ({
      id: w.id,
      name: w.name,
      rootPath: w.rootPath,
      ...said({ personal: w.personal, missing: w.missing }),
      projects: w.projects.map((p) => ({
        id: p.id,
        key: p.key,
        name: p.name,
        ...said({ archived: p.archived, pinned: p.pinned, missing: p.missing, noRepository: p.noRepository }),
        counts: p.counts,
        blocked: p.blocked,
        ...said({ openIssues: p.openIssues }),
        next: p.next,
        lastActivity: p.lastActivity,
      })),
    })),
  };
}
