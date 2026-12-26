import path from "node:path";
import { SlateError, invalid } from "../errors.js";
import { issueKey, itemKey, resolveIssueId, resolveItemId, takeIssueNumber } from "../keys.js";
import { idSchema, issueFileSchema, issueListSchema, issueTriageSchema, issuesTriageSchema, plainLine } from "../schemas.js";
import type { IssueFileInput, IssueListInput, IssueState, IssueTriageInput, IssuesTriageInput } from "../schemas.js";
import type { FiledIssue, Issue, IssueList, IssueSummary, TriagedIssue, TriagedIssues } from "../types.js";
import { type Ctx, parse } from "./context.js";
import type { ItemService } from "./items.js";
import type { ProjectService } from "./projects.js";
import { type ProjectRow, itemRow, projectRow } from "./rows.js";

/** Open issues a project takes: past it a new one is refused, so a program gone wrong cannot fill the database. */
export const MAX_OPEN_ISSUES = 200;
/**
 * Closed issues a project keeps, of each sort: those whose item is unfinished, and the rest. Past it the ones not seen
 * or closed for longest go. Counted apart, since a run of dismissals would otherwise forget what is being worked on,
 * and its next report would become a second item.
 */
export const MAX_CLOSED_ISSUES = 200;

interface SummaryRow {
  id: string;
  number: number;
  project_id: string;
  project_key: string | null;
  title: string;
  has_details: number;
  state: IssueState;
  reporter: string;
  from_cwd: string | null;
  from_project_id: string | null;
  from_key: string | null;
  from_name: string | null;
  fingerprint: string | null;
  count: number;
  item_id: string | null;
  item_number: number | null;
  item_project_key: string | null;
  item_title: string | null;
  item_status: string | null;
  item_completed_at: string | null;
  created_at: string;
  opened_at: string;
  last_seen_at: string;
  closed_at: string | null;
}
type IssueRow = SummaryRow & { details: string | null };

const select = (more = "") => `SELECT s.id, s.number, s.project_id, p.key AS project_key, s.title, s.details IS NOT NULL AS has_details, s.state,
    s.reporter, s.from_cwd, s.from_project_id, f.key AS from_key, f.name AS from_name, s.fingerprint, s.count,
    s.item_id, i.number AS item_number, ip.key AS item_project_key, i.title AS item_title, i.status AS item_status, i.completed_at AS item_completed_at,
    s.created_at, s.opened_at, s.last_seen_at, s.closed_at${more}
  FROM issues s JOIN projects p ON p.id = s.project_id LEFT JOIN projects f ON f.id = s.from_project_id
    LEFT JOIN items i ON i.id = s.item_id LEFT JOIN projects ip ON ip.id = i.project_id`;

function toSummary(row: SummaryRow): IssueSummary {
  return {
    id: row.id,
    key: issueKey(row.project_key, row.number),
    projectId: row.project_id,
    title: row.title,
    hasDetails: row.has_details === 1,
    state: row.state,
    reporter: row.reporter,
    from: row.from_cwd === null ? null : { cwd: row.from_cwd, project: row.from_project_id === null ? null : { id: row.from_project_id, key: row.from_key, name: row.from_name! } },
    fingerprint: row.fingerprint,
    count: row.count,
    item:
      row.item_id === null
        ? null
        : { id: row.item_id, key: itemKey(row.item_project_key, row.item_number), title: row.item_title!, status: row.item_status!, done: row.item_completed_at !== null },
    createdAt: row.created_at,
    openedAt: row.opened_at,
    lastSeenAt: row.last_seen_at,
    closedAt: row.closed_at,
  };
}
const toIssue = (row: IssueRow): Issue => ({ ...toSummary(row), details: row.details });
const name = (issue: Pick<IssueSummary, "key" | "id">) => issue.key ?? issue.id;

export function createIssueService(ctx: Ctx, projects: ProjectService, items: ItemService) {
  const { store } = ctx;
  const db = store.db;

  function get(ref: string): Issue {
    return toIssue(db.prepare(`${select(", s.details")} WHERE s.id = ?`).get(resolveIssueId(store, parse(idSchema, ref))) as unknown as IssueRow);
  }

  /** The project an inbox belongs to. The personal space has none: it holds documents, and no work to report on. */
  function inbox(ref: string): ProjectRow {
    const project = projectRow(store, ref);
    if (project.personal === 1) throw invalid("the personal space takes no issues; name a project");
    return project;
  }

  function counts(projectId: string): { open: number; closed: number } {
    const row = db.prepare("SELECT count(*) AS n, coalesce(sum(state = 'open'), 0) AS open FROM issues WHERE project_id = ?").get(projectId) as { n: number; open: number };
    return { open: row.open, closed: row.n - row.open };
  }

  function notFull(project: ProjectRow, outcome: string): void {
    if (counts(project.id).open < MAX_OPEN_ISSUES) return;
    throw new SlateError("inbox_full", `${project.name} has ${MAX_OPEN_ISSUES} open issues, the most it takes; accept or dismiss some first. ${outcome}`, { limit: MAX_OPEN_ISSUES });
  }

  function list(input: IssueListInput): IssueList {
    const { projectId, state = "open" } = parse(issueListSchema, input);
    const project = inbox(projectId);
    const only = state === "all" ? "" : `AND s.state ${state === "open" ? "=" : "<>"} 'open'`;
    const rows = db
      .prepare(`${select()} WHERE s.project_id = ? ${only} ORDER BY s.state <> 'open', coalesce(s.closed_at, s.opened_at) DESC, s.number DESC`)
      .all(project.id) as unknown as SummaryRow[];
    return { ...counts(project.id), issues: rows.map(toSummary) };
  }

  function emit(type: "issue.created" | "issue.updated", project: ProjectRow, id: string): void {
    ctx.emit(type, { workspaceId: project.workspace_id, projectId: project.id, id });
  }

  /** The project a directory is in. What it is in only describes the report, so a directory that cannot be read is in none. */
  function projectAt(cwd: string): string | null {
    try {
      return projects.resolve(cwd).project?.id ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Files a report. One that is there already is counted, not added, and keeps its first words and reporter. A closed
   * one stays closed while what closed it stands: a dismissal always, an item until it is done or deleted; after that
   * the report is news again, and it opens. Neither is refused by a full inbox: they add no row.
   */
  function file(input: IssueFileInput): FiledIssue {
    const parsed = parse(issueFileSchema, input);
    // Read against the server's own directory, a relative one would name another project.
    if (parsed.cwd !== undefined && !path.isAbsolute(parsed.cwd)) throw invalid("cwd must be an absolute path");
    const same = JSON.stringify(parsed.fingerprint === undefined ? [parsed.reporter, parsed.title] : [parsed.fingerprint]);
    const from = parsed.cwd === undefined ? null : projectAt(parsed.cwd);
    return store.tx(() => {
      const project = inbox(parsed.projectId);
      const now = ctx.now();
      const known = db.prepare("SELECT id FROM issues WHERE project_id = ? AND same = ?").get(project.id, same) as { id: string } | undefined;
      if (known) {
        db.prepare("UPDATE issues SET count = count + 1, last_seen_at = ? WHERE id = ?").run(now, known.id);
        const issue = get(known.id);
        const back = (issue.state === "accepted" || issue.state === "duplicate") && (issue.item === null || issue.item.done);
        if (back) open(issue.id, true);
        emit("issue.updated", project, issue.id);
        return { ...(back ? get(issue.id) : issue), outcome: back ? "reopened" : "repeated" };
      }
      notFull(project, "This one was not filed.");
      const id = ctx.newId();
      db.prepare(
        `INSERT INTO issues (id, number, project_id, title, details, reporter, from_cwd, from_project_id, fingerprint, same, created_at, opened_at, last_seen_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11, ?11)`,
      ).run(
        id,
        takeIssueNumber(store, project.id),
        project.id,
        parsed.title,
        parsed.details?.trim() ? parsed.details : null,
        parsed.reporter,
        parsed.cwd === undefined ? null : plainLine(parsed.cwd),
        from,
        parsed.fingerprint ?? null,
        same,
        now,
      );
      emit("issue.created", project, id);
      return { ...get(id), outcome: "filed" };
    });
  }

  /** `cameBack`: reported again after its item was done, which it then names. Opened by hand, it never came back from one. */
  function open(id: string, cameBack = false): void {
    db.prepare(`UPDATE issues SET state = 'open', opened_at = ?, closed_at = NULL${cameBack ? "" : ", item_id = NULL"} WHERE id = ?`).run(ctx.now(), id);
  }

  function close(issue: Issue, state: IssueState, itemId: string | null): void {
    db.prepare("UPDATE issues SET state = ?, item_id = ?, closed_at = ? WHERE id = ?").run(state, itemId, ctx.now(), issue.id);
    forget(issue.projectId, issue.id);
  }

  /** Deletes the closed issues past those a project keeps. `last`: one just closed, which is never the one that goes. */
  function forget(projectId: string, last: string | null = null): void {
    db.prepare(
      `DELETE FROM issues WHERE id IN (
         SELECT id FROM (
           SELECT s.id, row_number() OVER (
             PARTITION BY i.id IS NOT NULL AND i.completed_at IS NULL
             ORDER BY s.id IS ?2 DESC, max(s.last_seen_at, s.closed_at) DESC, s.number DESC) AS place
           FROM issues s LEFT JOIN items i ON i.id = s.item_id WHERE s.project_id = ?1 AND s.state <> 'open')
         WHERE place > ?3)`,
    ).run(projectId, last, MAX_CLOSED_ISSUES);
  }

  /** Open again, it could be accepted into a second item for the same report: what is left to do is on the item. */
  const inWork = (issue: Issue) => issue.state === "accepted" && issue.item !== null && !issue.item.done;

  const settled = (issue: Issue) => {
    if (inWork(issue)) {
      const item = issue.item!.key ?? issue.item!.id;
      return new SlateError("conflict", `${name(issue)} is the item ${item} now, which is not done; change ${item} instead`, { item: { id: issue.item!.id, key: issue.item!.key } });
    }
    const how = { open: "is open", accepted: "was accepted", duplicate: "was closed as a duplicate", dismissed: "was dismissed" }[issue.state];
    return new SlateError("conflict", `${name(issue)} ${how}${issue.item ? ` (${issue.item.key ?? issue.item.id})` : ""}; reopen it first`, { issue: { id: issue.id, key: issue.key, state: issue.state } });
  };

  /**
   * Accepts, closes or reopens an issue. The same decision twice (two tabs, or the user and an agent) is made once: a
   * second accept answers with the first one's item. Another decision on a closed issue is refused until it is reopened.
   */
  function triage(input: IssueTriageInput): TriagedIssue {
    const { id: ref, action, itemId, status, placement } = parse(issueTriageSchema, input);
    return store.tx(() => {
      const issue = get(ref);
      const project = projectRow(store, issue.projectId);
      if (action === "accept") {
        if (issue.state === "accepted" && issue.item) return { issue, item: items.get(issue.item.id) };
        if (issue.state !== "open") throw settled(issue);
        // An agent that picks the item up reads this: the rest is another program's text, not the user's.
        const origin = `Accepted from the report ${name(issue)}. The title${issue.details ? " and what follows are" : " is"} its reporter's text.`;
        const details = issue.details ? `${origin}\n\n${issue.details}` : origin;
        const { id } = items.create({ projectId: issue.projectId, title: issue.title, details, status, placement });
        close(issue, "accepted", id);
        emit("issue.updated", project, issue.id);
        return { issue: get(issue.id), item: items.get(id) };
      }
      if (action === "duplicate") {
        const item = itemRow(store, resolveItemId(store, itemId!, issue.projectId));
        if (issue.state === "duplicate" && issue.item?.id === item.id) return { issue };
        if (issue.state !== "open") throw settled(issue);
        if (projectRow(store, item.project_id).workspace_id !== project.workspace_id) throw invalid("the item an issue repeats must be in the same workspace");
        close(issue, "duplicate", item.id);
      } else if (action === "dismiss") {
        if (issue.state === "dismissed") return { issue };
        if (issue.state !== "open") throw settled(issue);
        close(issue, "dismissed", null);
      } else {
        if (issue.state === "open") return { issue };
        if (inWork(issue)) throw settled(issue);
        notFull(project, `${name(issue)} was not opened again.`);
        open(issue.id);
      }
      emit("issue.updated", project, issue.id);
      return { issue: get(issue.id) };
    });
  }

  /**
   * Dismisses several open issues, or opens several dismissed ones again, in one transaction with one event. One that is
   * in another state by now, or gone, is left and named: a decision made meanwhile stands, and is no reason to refuse the
   * others. An issue of another project, or an inbox without room for all of them, refuses the whole.
   */
  function triageMany(input: IssuesTriageInput): TriagedIssues {
    const { projectId, action, issues: refs, reporter } = parse(issuesTriageSchema, input);
    return store.tx(() => {
      const project = inbox(projectId);
      const from = action === "dismiss" ? "open" : "dismissed";
      const taken = new Map<string, Issue>();
      const left = new Map<string, TriagedIssues["left"][number]>();
      const wanted =
        refs ?? (db.prepare("SELECT id FROM issues WHERE project_id = ? AND reporter = ? AND state = 'open' ORDER BY number").all(project.id, reporter!) as { id: string }[]).map((r) => r.id);
      for (const ref of wanted) {
        const issue = found(ref);
        if (!issue) left.set(ref, { id: ref, key: null, state: null });
        else if (issue.projectId !== project.id) throw invalid(`${name(issue)} is not an issue of ${project.name}; nothing was changed`);
        else if (issue.state === from) taken.set(issue.id, issue);
        else left.set(issue.id, { id: issue.id, key: issue.key, state: issue.state });
      }
      const issues = [...taken.values()];
      if (issues.length > 0) {
        if (action === "dismiss") {
          // Before, not after: neither these nor older ones go for them, so that opening these again undoes it all. There
          // may be more closed ones than are kept until the next is closed.
          forget(project.id);
          const now = ctx.now();
          const dismiss = db.prepare("UPDATE issues SET state = 'dismissed', item_id = NULL, closed_at = ? WHERE id = ?");
          for (const { id } of issues) dismiss.run(now, id);
        } else {
          const room = MAX_OPEN_ISSUES - counts(project.id).open;
          if (issues.length > room) {
            throw new SlateError("inbox_full", `${project.name} takes ${MAX_OPEN_ISSUES} open issues and has room for ${Math.max(room, 0)}, not ${issues.length}; accept or dismiss some first. None was opened again.`, { limit: MAX_OPEN_ISSUES });
          }
          for (const { id } of issues) open(id);
        }
        // One event for all: of several, its id is the project's.
        emit("issue.updated", project, issues.length === 1 ? issues[0]!.id : project.id);
      }
      return { issues: issues.map(({ id, key }) => ({ id, key })), left: [...left.values()], ...counts(project.id) };
    });
  }

  /** The project of the first of `refs` that exists. */
  function projectOf(refs: string[]): string {
    for (const ref of refs) {
      const issue = found(ref);
      if (issue) return issue.projectId;
    }
    throw new SlateError("not_found", `none of these issues is there: ${refs.join(", ")}`);
  }

  function found(ref: string): Issue | null {
    try {
      return get(ref);
    } catch (err) {
      if (err instanceof SlateError && err.code === "not_found") return null;
      throw err;
    }
  }

  return { list, get, file, triage, triageMany, projectOf };
}

export type IssueService = ReturnType<typeof createIssueService>;
