import { ChevronRight } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type Board, type IssueList, type IssueSummary, type ItemIssue, type Project, type ProjectDetail, type TriageInput, api } from "../api";
import { since } from "../home";
import { keys, useIssue } from "../queries";
import type { UrlState } from "../url";
import { Button, PageSurface } from "../vendor/strata";
import styles from "./Issues.module.css";
import { LinkPicker } from "./LinkPicker";
import { INERT, KEY_LINK, Markdown, keyLink } from "./Markdown";
import { Loading, Trouble } from "./Trouble";

type Tab = "open" | "closed";
const NONE: ReadonlySet<string> = new Set();

/** An issue as it was selected: closed and opened again since, it is another, which nobody selected. */
const pick = (issue: IssueSummary) => `${issue.id} ${issue.openedAt}`;
const label = (it: { key: string | null; id: string }) => it.key ?? it.id;
const at = (iso: string) => new Date(iso).toLocaleString();
const times = (count: number) => <span className={styles.count} title={`Reported ${count} times`}><span aria-hidden="true">×{count}</span><span className="visually-hidden">Reported {count} times</span></span>;

/** What a decision did, said above the list, with the step that follows it. */
interface Notice {
  text: string;
  action?: { label: string; run: () => void };
}

interface Props {
  project: ProjectDetail;
  issues: IssueList | undefined;
  error: Error | null;
  onRetry: () => void;
  /** Where an accepted issue can go. */
  board: Board | undefined;
  /** The workspace's, to name the project of an item found for "duplicate of". */
  projects: Project[];
  /** The issue in the address: its key, or its id. */
  open: string | null;
  onOpen: (issue: string | null) => void;
  /** Puts the address right: an issue known by an older key, or none when it is gone. */
  onMoved: (to: Partial<UrlState>) => void;
  onItem: (id: string) => void;
}

/** The project's inbox: what agents and programs reported, each to accept onto the board, close as a duplicate, or dismiss. */
export function Issues({ project, issues, error, onRetry, board, projects, open, onOpen, onMoved, onItem }: Props) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<Tab>("open");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NONE);
  const said = useRef<HTMLDivElement>(null);
  const opened = open === null ? undefined : issues?.issues.find((i) => i.id === open || i.key === open.toUpperCase());
  // An open issue shows in the list it is in, also when someone else closes it meanwhile; while it is decided here, it stays put.
  const tab: Tab = opened && !deciding ? (opened.state === "open" ? "open" : "closed") : picked;
  const list = (issues?.issues ?? []).filter((i) => (i.state === "open") === (tab === "open") || (deciding && i === opened));

  // One closed elsewhere meanwhile is selected no more. A single issue is dismissed in its own row.
  const several = tab === "open" && list.length > 1;
  const selected = several ? list.filter((i) => chosen.has(pick(i))) : [];

  const missing = open !== null && issues !== undefined && !opened;
  useEffect(() => {
    if (!missing) return;
    let stale = false;
    const settle = (to: Partial<UrlState>) => {
      if (!stale) onMoved(to);
    };
    // A link may carry a key the project had before, or name another project's issue: it opens there, as an item does.
    api.issue(open!).then(
      (found) => {
        if (found.projectId === project.id && label(found) === open) return void onRetry(); // filed since the list was read
        settle({ project: found.projectId, issue: label(found) });
      },
      () => settle({ issue: null }),
    );
    return () => {
      stale = true;
    };
    // The callbacks are new functions at each render, and do the same.
  }, [missing, open]);

  // The row that was decided is gone, and the focus with it: what became of it is the place to go on from.
  useEffect(() => {
    if (notice) said.current?.focus();
  }, [notice]);

  const show = (next: Tab) => {
    setPicked(next);
    setChosen(NONE);
    setNotice(null);
    if (opened) onOpen(null);
  };
  const toggle = (issue: IssueSummary) => {
    setPicked(tab);
    setNotice(null);
    onOpen(issue === opened ? null : label(issue));
  };
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: keys.issues(project.id) }), qc.invalidateQueries({ queryKey: ["issue"] }), qc.invalidateQueries({ queryKey: keys.board(project.id) }), qc.invalidateQueries({ queryKey: ["item"] })]);

  const decide = async (issue: IssueSummary, decision: TriageInput) => {
    setPicked(tab);
    setDeciding(true);
    try {
      const { issue: now, item } = await api.triageIssue(issue.id, decision);
      await refresh();
      onOpen(null);
      const name = label(issue);
      const undo = { label: "Undo", run: () => void decide(issue, { action: "reopen" }).catch((err: unknown) => setNotice({ text: `${name} was not reopened: ${(err as Error).message}` })) };
      if (item) setNotice({ text: `Accepted ${name}: it is ${label(item)} now.`, action: { label: `Open ${label(item)}`, run: () => onItem(item.id) } });
      else if (now.state === "duplicate") setNotice({ text: `Closed ${name} as a duplicate of ${now.item ? label(now.item) : "a deleted card"}.`, action: undo });
      else if (now.state === "dismissed") setNotice({ text: `Dismissed ${name}.`, action: undo });
      else setNotice({ text: `Reopened ${name}: it is under Open again.` });
    } finally {
      setDeciding(false);
    }
  };

  const choose = (issues: IssueSummary[]) => {
    setChosen(new Set(issues.map(pick)));
    setNotice(null);
  };
  const some = (n: number) => `${n} ${n === 1 ? "issue" : "issues"}`;

  /** Opens again what one dismissal closed. When it cannot, the offer stays: the inbox may be full only for now. */
  const undoMany = async (ids: string[]) => {
    setPicked(tab);
    setDeciding(true);
    try {
      const { issues: back, left } = await api.triageIssues(project.id, { action: "reopen", issues: ids });
      await refresh();
      setPicked("open");
      const rest = left.length > 0 ? ` ${left.length === 1 ? "One was" : `${left.length} were`} left: reopened, decided otherwise or deleted since.` : "";
      setNotice({ text: `Reopened ${some(back.length)}.${rest}` });
    } catch (err) {
      setNotice({ text: `Nothing was reopened: ${(err as Error).message}`, action: { label: "Undo", run: () => void undoMany(ids) } });
    } finally {
      setDeciding(false);
    }
  };

  const dismissMany = async () => {
    const ids = selected.map((i) => i.id);
    setPicked("open");
    setDeciding(true);
    try {
      const { issues: gone } = await api.triageIssues(project.id, { action: "dismiss", issues: ids });
      await refresh();
      setChosen(NONE);
      if (opened && ids.includes(opened.id)) onOpen(null);
      const undo = gone.map((i) => i.id);
      setNotice({ text: `Dismissed ${some(gone.length)}.`, ...(undo.length > 0 ? { action: { label: "Undo", run: () => void undoMany(undo) } } : {}) });
    } catch (err) {
      setNotice({ text: `Nothing was dismissed: ${(err as Error).message}` });
    } finally {
      setDeciding(false);
    }
  };

  return (
    <PageSurface kind="planning">
      <div className="st-plan-top">
        <h1>Issues</h1>
      </div>
      <p className={`st-lead ${styles.lead}`}>Problems that agents and programs reported. They stay off the board until you accept them.</p>
      {!issues ? (
        error ? <Trouble title="The issues did not load" detail={error.message} onRetry={onRetry} /> : <Loading what="the issues" />
      ) : (
        <>
          <div className={`st-view-switch ${styles.tabs}`} role="group" aria-label="Issues shown">
            {(["open", "closed"] as const).map((t) => (
              <button key={t} type="button" aria-pressed={tab === t} onClick={() => show(t)}>
                {t === "open" ? "Open" : "Closed"} <code>{issues[t]}</code>
              </button>
            ))}
          </div>
          <div ref={said} role="status" tabIndex={-1} className={`${styles.said} ${notice ? styles.notice : ""}`}>
            {notice && (
              <>
                <span>{notice.text}</span>
                {notice.action && (
                  <Button tone="quiet" disabled={deciding} onClick={notice.action.run}>
                    {notice.action.label}
                  </Button>
                )}
              </>
            )}
          </div>
          {several && <Selection list={list} selected={selected} busy={deciding} onChoose={choose} onDismiss={() => void dismissMany()} />}
          {list.length > 0 ? (
            <ul className={styles.list} aria-label={tab === "open" ? "Open issues" : "Closed issues"}>
              {list.map((issue) => (
                <Row key={issue.id} issue={issue} expanded={issue === opened} onToggle={() => toggle(issue)} {...(several ? { selected: selected.includes(issue), onSelect: () => choose(selected.includes(issue) ? selected.filter((i) => i !== issue) : [...selected, issue]) } : {})}>
                  <Detail issue={issue} workspaceId={project.workspaceId} board={board} projectName={(id) => projects.find((p) => p.id === id)?.name ?? ""} onDecide={(d) => decide(issue, d)} onItem={onItem} />
                </Row>
              ))}
            </ul>
          ) : tab === "closed" ? (
            <p className={styles.empty}>No closed issues. Accepted, duplicate and dismissed ones show here.</p>
          ) : (
            <div className={styles.empty}>
              <p>{issues.closed > 0 ? "No open issues." : "Nothing reported yet."}</p>
              <p>
                An agent files one with <code>file_issue</code>, a script with <code>slate issue "What is wrong" --project {project.key ?? project.id}</code>.
              </p>
            </div>
          )}
        </>
      )}
    </PageSurface>
  );
}

/** Over the open issues: selects all of them, or one reporter's, and dismisses what is selected. */
function Selection({ list, selected, busy, onChoose, onDismiss }: { list: IssueSummary[]; selected: IssueSummary[]; busy: boolean; onChoose: (issues: IssueSummary[]) => void; onDismiss: () => void }) {
  const all = useRef<HTMLInputElement>(null);
  const partly = selected.length > 0 && selected.length < list.length;
  useEffect(() => {
    if (all.current) all.current.indeterminate = partly;
  }, [partly]);
  const reporters = new Map<string, IssueSummary[]>();
  for (const i of list) reporters.set(i.reporter, [...(reporters.get(i.reporter) ?? []), i]);
  const from = selected[0]?.reporter;
  // Named only while exactly its issues are selected, however that came about.
  const whole = from !== undefined && selected.every((i) => i.reporter === from) && selected.length === reporters.get(from)!.length ? from : "";
  return (
    <div className={styles.selection} role="group" aria-label="Dismiss several issues">
      <label className={styles.all}>
        <input ref={all} type="checkbox" checked={selected.length === list.length} disabled={busy} onChange={(e) => onChoose(e.target.checked ? list : [])} />
        Select all
      </label>
      {reporters.size > 1 && (
        <select className={styles.from} aria-label="Select all from a reporter" value={whole} disabled={busy} onChange={(e) => onChoose(reporters.get(e.target.value) ?? [])}>
          <option value="">Select from…</option>
          {[...reporters].map(([name, theirs]) => (
            <option key={name} value={name}>
              {name} ({theirs.length})
            </option>
          ))}
        </select>
      )}
      <Button tone="outline" className={styles.dismiss} disabled={busy || selected.length === 0} onClick={onDismiss}>
        Dismiss{selected.length > 0 && ` ${selected.length}`}
      </Button>
    </div>
  );
}

/** What was decided, in words. */
function outcome(issue: IssueSummary): string {
  const item = issue.item ? label(issue.item) : null;
  if (issue.state === "accepted") return item ? `Accepted as ${item}` : "Accepted, card deleted";
  if (issue.state === "duplicate") return item ? `Duplicate of ${item}` : "Duplicate, card deleted";
  return "Dismissed";
}

function Row({ issue, expanded, onToggle, selected, onSelect, children }: { issue: IssueSummary; expanded: boolean; onToggle: () => void; selected?: boolean; onSelect?: () => void; children: ReactNode }) {
  const panel = useId();
  const row = useRef<HTMLLIElement>(null);
  // A link to one far down the list.
  useEffect(() => {
    if (expanded) row.current?.scrollIntoView({ block: "nearest" });
  }, [expanded]);
  return (
    <li ref={row} className={`${styles.row} ${expanded ? styles.expanded : ""}`} data-issue={label(issue)}>
      {onSelect && (
        <label className={styles.select}>
          <input type="checkbox" aria-label={`Select ${label(issue)}`} checked={selected === true} onChange={onSelect} />
        </label>
      )}
      <button type="button" className={styles.head} aria-expanded={expanded} aria-controls={expanded ? panel : undefined} onClick={onToggle}>
        <ChevronRight className={styles.chevron} aria-hidden="true" />
        <span className={styles.main}>
          <span className={styles.title}>
            <code>{label(issue)}</code> <strong>{issue.title}</strong>{" "}
            {issue.count > 1 && times(issue.count)}
          </span>
          <span className={styles.meta}>
            <span>{issue.reporter}</span>
            {issue.from?.project && issue.from.project.id !== issue.projectId && <span>from {issue.from.project.name}</span>}
            <span title={at(issue.lastSeenAt)}>{issue.count > 1 ? `last seen ${since(issue.lastSeenAt)}` : since(issue.lastSeenAt)}</span>
            {issue.state !== "open" && <span className={styles.state}>{outcome(issue)}</span>}
          </span>
        </span>
      </button>
      {expanded && (
        <div id={panel} className={styles.panel} role="region" aria-label={`${label(issue)} in full`}>
          {children}
        </div>
      )}
    </li>
  );
}

interface DetailProps {
  issue: IssueSummary;
  workspaceId: string;
  board: Board | undefined;
  projectName: (id: string) => string;
  onDecide: (decision: TriageInput) => Promise<void>;
  onItem: (id: string) => void;
}

/** The report itself, where it came from, and what to do with it. */
function Detail({ issue, workspaceId, board, projectName, onDecide, onItem }: DetailProps) {
  const full = useIssue(issue.id);
  const [asking, setAsking] = useState<"accept" | "duplicate" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buttons = useRef<HTMLDivElement>(null);
  /** It was closed elsewhere while open here: said, since what was being filled in is gone. */
  const [closed, setClosed] = useState<string | null>(null);
  const news = useRef<HTMLParagraphElement>(null);
  const was = useRef(issue.state);
  useEffect(() => {
    // A decision made here is said above the list.
    if (busy) return;
    if (was.current === "open" && issue.state !== "open") {
      setAsking(null);
      setError(null);
      setClosed(`${label(issue)} was closed elsewhere: ${outcome(issue)}.`);
    } else if (issue.state === "open") setClosed(null);
    was.current = issue.state;
  }, [busy, issue]);
  useEffect(() => {
    // The button or the field that had the focus went with the choice.
    if (closed && (document.activeElement === null || document.activeElement === document.body)) news.current?.focus();
  }, [closed]);
  const ask = (what: "accept" | "duplicate" | null) => {
    setAsking(what);
    setError(null);
  };
  /** Backs out of a choice, to the button that asked for it. */
  const back = () => {
    const from = asking;
    ask(null);
    buttons.current?.querySelector<HTMLElement>(`[data-ask="${from}"]`)?.focus();
  };
  const decide = (decision: TriageInput) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    onDecide(decision).catch((err: unknown) => {
      setBusy(false);
      setError(err instanceof Error ? err.message : String(err));
    });
  };
  const item = issue.item;
  const unfinished = issue.state === "accepted" && item !== null && !item.done;

  return (
    <>
      {issue.hasDetails &&
        (full.data?.details ? (
          <Markdown className={styles.details} source={full.data.details} breaks components={INERT} />
        ) : full.error ? (
          <p className={styles.error} role="alert">
            The details did not load: {full.error.message}
          </p>
        ) : (
          <Loading what="the details" />
        ))}
      <dl className={styles.facts}>
        <div>
          <dt>Reported by</dt>
          <dd>{issue.reporter}</dd>
        </div>
        {issue.from && (
          <div>
            <dt>From</dt>
            <dd>
              {issue.from.project && `${issue.from.project.name} · `}
              <span className={styles.path}>{issue.from.cwd}</span>
            </dd>
          </div>
        )}
        <div>
          <dt>{issue.count > 1 ? "First seen" : "Seen"}</dt>
          <dd>{at(issue.createdAt)}</dd>
        </div>
        {issue.count > 1 && (
          <div>
            <dt>Last seen</dt>
            <dd>
              {at(issue.lastSeenAt)}, {issue.count} times in all
            </dd>
          </div>
        )}
        {issue.fingerprint && (
          <div>
            <dt>Fingerprint</dt>
            <dd className={styles.path}>{issue.fingerprint}</dd>
          </div>
        )}
        {item && (
          <div>
            <dt>{issue.state === "open" ? "Came back after" : issue.state === "accepted" ? "Accepted as" : "Duplicate of"}</dt>
            <dd>
              <button type="button" className={styles.item} onClick={() => onItem(item.id)}>
                {item.key && <code>{item.key}</code>} {item.title}
              </button>
              {item.done && " (done)"}
            </dd>
          </div>
        )}
      </dl>
      <p ref={news} role="status" tabIndex={-1} className={closed ? styles.news : "visually-hidden"}>
        {closed}
      </p>
      <div ref={buttons} className={styles.actions}>
        {issue.state === "open" ? (
          <>
            <Button tone="primary" data-ask="accept" aria-expanded={asking === "accept"} disabled={busy || !board} onClick={() => ask(asking === "accept" ? null : "accept")}>
              Accept…
            </Button>
            <Button tone="outline" data-ask="duplicate" aria-expanded={asking === "duplicate"} disabled={busy} onPointerDown={(e) => e.stopPropagation()} onClick={() => ask(asking === "duplicate" ? null : "duplicate")}>
              Duplicate of…
            </Button>
            <Button tone="quiet" disabled={busy} onClick={() => decide({ action: "dismiss" })}>
              Dismiss
            </Button>
          </>
        ) : (
          !unfinished && (
            <Button tone="outline" disabled={busy} onClick={() => decide({ action: "reopen" })}>
              Reopen
            </Button>
          )
        )}
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {issue.state === "open" && asking === "accept" && board && <Accept issue={issue} board={board} busy={busy} onAccept={decide} onCancel={back} />}
      {issue.state === "open" && asking === "duplicate" && (
        <LinkPicker
          label="Duplicate of"
          workspaceId={workspaceId}
          exclude={NONE as Set<string>}
          error={null}
          projectName={projectName}
          onPick={(other) => decide({ action: "duplicate", itemId: other.id })}
          onClose={back}
        />
      )}
    </>
  );
}

/** Where the new card goes: a column, and its place there. */
function Accept({ issue, board, busy, onAccept, onCancel }: { issue: IssueSummary; board: Board; busy: boolean; onAccept: (d: TriageInput) => void; onCancel: () => void }) {
  const [status, setStatus] = useState(() => (board.columns.find((c) => c.isDefault) ?? board.columns[0])?.key ?? "");
  const [place, setPlace] = useState("bottom");
  const column = board.columns.find((c) => c.key === status);
  // A card that left the column while the form was open is no place in it.
  const where = place === "top" || place === "bottom" || column?.items.some((i) => i.id === place) ? place : "bottom";
  return (
    <form
      className={styles.accept}
      aria-label={`Accept ${label(issue)}`}
      onSubmit={(e) => {
        e.preventDefault();
        onAccept({ action: "accept", status, ...(where === "top" || where === "bottom" ? { position: where } : { after: where }) });
      }}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onCancel();
      }}
    >
      <label className={styles.field}>
        <span>Column</span>
        <select
          autoFocus
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPlace("bottom");
          }}
        >
          {board.columns.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label className={styles.field}>
        <span>Place</span>
        <select value={where} onChange={(e) => setPlace(e.target.value)}>
          <option value="top">Top</option>
          <option value="bottom">Bottom</option>
          {(column?.items ?? []).map((i) => (
            <option key={i.id} value={i.id}>
              After {i.key ? `${i.key} ` : ""}
              {i.title}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.buttons}>
        <Button type="button" tone="quiet" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" tone="primary" disabled={busy}>
          Add to the board
        </Button>
      </div>
    </form>
  );
}

/** On a card: the issues accepted as it or closed as its duplicates, each a link to it. */
export function ItemIssues({ issues }: { issues: ItemIssue[] }) {
  return (
    <ul className={styles.onItem}>
      {issues.map((i) => (
        <li key={i.id}>
          {i.key ? keyLink(`${KEY_LINK}${i.key}`, i.key) : "Issue"}
          <span>
            {i.reporter}
            {i.count > 1 && ` · ×${i.count}`} · {since(i.lastSeenAt)}
            {i.state === "open" && " · came back"}
          </span>
        </li>
      ))}
    </ul>
  );
}
