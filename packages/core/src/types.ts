import type { ChecklistPoint, ChecklistProgress } from "./ticks.js";
import type { CommitInfo } from "./git.js";
import type { ArrivalKind, FindingState, IssueState, LinkKind, MessageKind, RefType, Severity, StatusKind, Verdict } from "./schemas.js";
import type { SheetCell } from "./sheet.js";
import type { SheetView } from "./sheet-moves.js";

export type { CommitInfo, MentioningCommit } from "./git.js";

export interface Workspace {
  id: string;
  name: string;
  rootPath: string;
  /** slate's own workspace for the personal space (see `personal`); the UI does not list it with the others. */
  personal: boolean;
  createdAt: string;
  updatedAt: string;
  missing: boolean;
}

export interface WorkspaceWithCounts extends Workspace {
  projectCount: number;
}

export interface Project {
  id: string;
  /** The personal space: artifacts that belong to no repository, kept by slate in $SLATE_HOME/personal. */
  personal: boolean;
  /** Created with no path: `path` is then a folder slate keeps for it ($SLATE_HOME/projects/<id>), until a repository's is set. */
  noRepository: boolean;
  /** 2 to 5 letters, unique across the store: the prefix of item keys (SLT in SLT-42). */
  key: string | null;
  /** Items move from git activity: first commit → first active column, on the default branch → first review column. */
  gitTransitions: boolean;
  /** Its web pages and designs may load libraries, styles and fonts from public CDNs (see ARTIFACT_CDNS). */
  artifactCdns: boolean;
  /** The opt-in roadmap file slate keeps in the board-file format, relative to the project root; null when off. */
  roadmapFile: string | null;
  /** The server regenerates docs/architecture (facts.json, views, flows) when the repository's HEAD moves. */
  archAuto: boolean;
  /** The last of those runs; null before the first (and after the flag is turned on again). */
  archRun: ArchRun | null;
  workspaceId: string;
  name: string;
  path: string;
  description: string | null;
  milestones: string[];
  archived: boolean;
  /** Its place, from 1, in the user's list of pinned projects, one list for every workspace; null when it is not pinned. An archived one is not shown there. */
  pinned: number | null;
  createdAt: string;
  updatedAt: string;
  missing: boolean;
}

/** generated: the files follow HEAD; skipped: TypeScript 7 is missing (reason says how to install it); failed: reason says why. */
export type ArchRunState = "generated" | "skipped" | "failed";

export interface ArchRun {
  state: ArchRunState;
  /** The HEAD commit the run was for. */
  head: string;
  /** When it ended. */
  at: string;
  /** Why it was skipped or failed; when generated, what `slate arch check` still reports (else null). */
  reason: string | null;
}

export interface ProjectDetail extends Project {
  statuses: Status[];
  inheritsStatuses: boolean;
  /** Only in the answer to the update that gave a project its first repository: slate's folder for it, left because there are files in it. */
  keptFolder?: string;
}

export interface Status {
  key: string;
  label: string;
  position: number;
  kind: StatusKind;
  isDefault: boolean;
}

/** Who moved an item: the user in slate's page, an agent over MCP, or slate itself, following git. */
export type Mover = "user" | "agent" | "slate";

/** One change of an item's column. `from` is null for the column it was made in. */
export interface ItemMove {
  itemId: string;
  projectId: string;
  /** The columns as they were then. `from`'s label and kind are null when its column was not on the board. */
  from: { key: string; label: string | null; kind: StatusKind | null } | null;
  to: { key: string; label: string; kind: StatusKind };
  /** Null when slate was not told, as by the CLI or another client of the HTTP API. */
  by: Mover | null;
  /** The program an agent moved it with, by the name that program gives itself ("claude-code"). Null when it gave none. */
  client: string | null;
  at: string;
}

/** Someone working on an item, until `until` (ISO); expired claims are reported as null. */
export interface Claim {
  by: string;
  until: string;
}

export interface Item {
  id: string;
  /** Readable alias for the id: the project key and the item's number, `SLT-42`. Accepted wherever an id is. */
  key: string | null;
  projectId: string;
  title: string;
  details: string | null;
  status: string;
  sortKey: string;
  milestone: string | null;
  priority: number;
  tags: string[];
  revision: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  claim: Claim | null;
  /** The checklist in the details; absent when there is none. */
  checklist?: ChecklistProgress;
}

export interface Ref {
  id: string;
  itemId: string;
  type: RefType;
  target: string;
  label: string | null;
  createdAt: string;
  /**
   * Commit refs only, and only on reads that resolve them (item detail over REST and MCP):
   * the commit in the first workspace repository that has it (the item's project first), or null
   * when no repository of the workspace has the sha.
   */
  commit?: ProjectCommit | null;
  /**
   * Artifact refs only: the artifact the ref points to (its target is the artifact's id), or null when it is not on
   * this machine: deleted, or the ref came with a board file from another one.
   */
  artifact?: RefArtifact | null;
  /** Pr refs only, in the item detail agents read: the pull request's status, when it is already known. */
  pr?: PrStatus;
}

/** A pull request on GitHub; `checks` is null when it has none. */
export interface PrStatus {
  number: number;
  state: "open" | "draft" | "merged" | "closed";
  checks: "passing" | "failing" | "running" | null;
}

/** The status of an item's pr refs by ref id, only those that are known; `pending` while more are being read. */
export interface ItemPrs {
  refs: Record<string, PrStatus>;
  pending: boolean;
}

/** The same for a project's unfinished items, by item id. */
export interface ProjectPrs {
  items: Record<string, PrStatus[]>;
  pending: boolean;
}

/** The artifact an artifact ref points to, as a card shows it. */
export interface RefArtifact {
  id: string;
  key: string | null;
  projectId: string;
  kind: ArtifactKind;
  title: string;
}

/** A commit and the project whose repository it was read from. */
export interface ProjectCommit extends CommitInfo {
  projectId: string;
  projectName: string;
  projectPath: string;
}

/** A commit related to an item: attached as a ref, or discovered because its message mentions the item id. */
export interface ItemCommit extends ProjectCommit {
  source: "ref" | "discovered";
  /** The commit ref's id when source is 'ref'. */
  refId: string | null;
}

/** An item's commits at a glance, for cards and rows. */
export interface ItemCommitSummary {
  /** Distinct commits: attached commit refs that resolve plus commits whose message mentions the item id. */
  count: number;
  /** The newest of them. */
  last: { sha: string; shortSha: string; date: string };
}

/** A commit that mentions or is attached to items of the project, with those item ids. */
export interface ProjectRecentCommit extends ProjectCommit {
  itemIds: string[];
}

/** Every item's commits in one pass over the workspace's repositories (`projects.commits`). */
export interface ProjectCommits {
  /** By item id; items with no commits are absent. */
  items: Record<string, ItemCommitSummary>;
  /** Newest first, at most `recent`. */
  recent: ProjectRecentCommit[];
}

export interface Link {
  fromId: string;
  toId: string;
  kind: LinkKind;
  createdAt: string;
}

export interface LinkedItem {
  id: string;
  key: string | null;
  projectId: string;
  title: string;
  status: string;
  done: boolean;
}

export interface ItemLinks {
  blockedBy: LinkedItem[];
  blocks: LinkedItem[];
  relates: LinkedItem[];
}

export interface ItemDetail extends Item {
  refs: Ref[];
  links: ItemLinks;
  blocked: boolean;
  /** The issues accepted as this item or closed as its duplicates, and those that came back once it was done; absent when there are none. */
  issues?: ItemIssue[];
  /** What was left on it for whoever comes next; absent when its thread is empty. */
  thread?: ItemThread;
  /** The reviews of its work in short; absent when there are none. */
  reviews?: ItemReviews;
  /** Only in the answer to a move to a done column that left points of the checklist not ticked, questions or findings open, or its latest commit without a clear review: in words. */
  warning?: string;
  /** Only in the answer to a claim: what is current of the messages on its project. */
  projectMessages?: ProjectNews;
}

/** The checklist in an item's details, point by point, with how many are ticked. */
export interface Checklist {
  id: string;
  key: string | null;
  title: string;
  revision: number;
  done: number;
  total: number;
  points: ChecklistPoint[];
}

/** An issue as its item shows it. */
export interface ItemIssue {
  id: string;
  key: string | null;
  state: IssueState;
  reporter: string;
  count: number;
  lastSeenAt: string;
}

export interface ItemSummary {
  id: string;
  key: string | null;
  claim: Claim | null;
  title: string;
  status: string;
  milestone: string | null;
  priority: number;
  tags: string[];
  refCount: number;
  /** The checklist in the details; absent when there is none. */
  checklist?: ChecklistProgress;
  /** Questions of its thread not settled yet; absent when there are none. */
  openQuestions?: number;
  /** Findings of its reviews not settled yet; absent when there are none. */
  openFindings?: number;
  blocked: boolean;
  /** Open blockers (not in a done column), in link order; empty when not blocked. */
  blockedBy: { id: string; title: string }[];
  revision: number;
}

export interface BoardColumn extends Status {
  count: number;
  items: ItemSummary[];
}

export interface Board {
  project: Project;
  columns: BoardColumn[];
  /** Absent when nothing is current. */
  projectMessages?: ProjectNews;
}

export interface Context {
  workspace: Workspace | null;
  project: Project | null;
  /** The git branch checked out at the directory, when it is in a repository. */
  branch: string | null;
  /** The item the branch names (`slate/SLT-42-…`, made by `slate start`), when it is an item of the project. */
  item: Item | null;
}

export interface ScanCandidate {
  path: string;
  name: string;
  registered: boolean;
}

export interface NextResult {
  item: ItemDetail | null;
  skippedBlocked: number;
  /** Items passed over because someone else holds a claim on them. */
  skippedClaimed: number;
  /** What is current of the project's own messages; absent when nothing is. */
  projectMessages?: ProjectNews;
}

export interface OverviewProject extends Project {
  /** Items per status kind. */
  counts: Record<StatusKind, number>;
  /** Items not in a done column that have an open blocker. */
  blocked: number;
  /** Issues waiting in its inbox. */
  openIssues: number;
  /** Open questions to the user, in the threads of its items and on the project itself. */
  waitingQuestions: number;
  /** What get_next would return for this project, or null. */
  next: { id: string; title: string } | null;
  /** The latest change to the project or any of its items (ISO time). */
  lastActivity: string;
}

export interface OverviewWorkspace extends Workspace {
  /** All projects, archived included (see `archived`), by name. */
  projects: OverviewProject[];
}

export interface Overview {
  workspaces: OverviewWorkspace[];
}

/** An item a statistic counts. */
export interface StatsCard {
  id: string;
  key: string | null;
  projectId: string;
  title: string;
  status: string;
  statusLabel: string;
  kind: StatusKind;
  milestone: string | null;
  priority: number;
  tags: string[];
  createdAt: string;
  /** The last change to it, message or answer in its thread, review, settled finding or attached reference. */
  touchedAt: string;
  completedAt: string | null;
}

/** Items that have something in common; `name` null for those without a milestone. */
export interface StatsGroup {
  name: string | null;
  items: string[];
}

/** How long something took, in milliseconds. */
export interface StatsSpan {
  median: number;
  /** Nine in ten took this long or less. */
  slow: number;
  /** The items measured, the slowest first. */
  items: string[];
  /** How long each of them took, in the same order. */
  times: number[];
}

/** One week, from its Monday in the time zone of the machine slate runs on. The last one is not over yet. */
export interface StatsWeek {
  /** YYYY-MM-DD. */
  start: string;
  made: string[];
  finished: string[];
  /** Items open when it ended (now, for the last one), of those that still exist. */
  open: number;
}

/** An open item, and the open ones that wait for it, directly or through others. */
export interface StatsWaiting {
  id: string;
  items: string[];
}

export interface ProjectStats {
  id: string;
  key: string | null;
  name: string;
  open: string[];
  review: string[];
  stale: string[];
  blocked: string[];
  /** Finished in the last 28 days. */
  finished: string[];
}

/** How a project, or all of them, is going (see services/stats.ts). Lists hold item ids; `cards` says what those are. */
export interface Stats {
  at: string;
  staleDays: number;
  /** When slate recorded its first move; null when it has none. Times that need moves count only items made since. */
  movesSince: string | null;
  open: string[];
  /** How many are done. */
  done: number;
  /** In a review column: what waits for the user. */
  review: string[];
  /** In an active column, and stale. */
  stuck: string[];
  /** Open, and not touched for `staleDays`, the longest first. */
  stale: string[];
  blocked: string[];
  /** The items the most others wait for, those first. */
  waitedFor: StatsWaiting[];
  /** Up to twelve, oldest first, none from before the first item. */
  weeks: StatsWeek[];
  /** Of the items finished in the last twelve weeks. Null when there are none. */
  createdToDone: StatsSpan | null;
  startedToDone: StatsSpan | null;
  /** Open items by age, the youngest first. */
  ages: StatsGroup[];
  /** Open items by column; for several projects, by what the columns are for. */
  columns: StatsGroup[];
  priorities: StatsGroup[];
  /** Null for several projects, whose milestones are their own. */
  milestones: StatsGroup[] | null;
  tags: StatsGroup[];
  /** The time items spent in each column they left in the last twelve weeks. Null for several projects. */
  stays: { key: string; label: string; time: StatsSpan | null }[] | null;
  /** Each project, when several were asked for. */
  projects: ProjectStats[];
  cards: Record<string, StatsCard>;
}

/** A TODO or FIXME comment found by `todos.scan`. */
export interface TodoComment {
  /** Relative to the project root, `/` separators. */
  path: string;
  /** 1-based. */
  line: number;
  kind: "TODO" | "FIXME";
  /** The comment's text after the marker, without comment delimiters; may be empty. */
  text: string;
  /** The title an item for it gets: the text, or `<kind> in <path>` when the text is empty. */
  title: string;
  /** The file ref an item for it gets: `path#L<line>`. */
  target: string;
  /** The item tracking it (one with this file ref, or with this title and a file ref to this path), or the one this scan created; null when none does. */
  item: { id: string; key: string | null; title: string; status: string } | null;
  /** True when this scan created the item. */
  created: boolean;
}

export interface TodoScan {
  todos: TodoComment[];
  /** Text files read. */
  files: number;
  /** Items created by this scan (`add`). */
  created: number;
  /** True when the scan stopped at its file or comment limit; the list is then partial. */
  truncated: boolean;
}

export type RefContent =
  | {
      ref: Ref;
      path: string;
      state: "ok";
      /** The whole file's size in bytes. */
      size: number;
      /** The file's text, or only the ref's lines when it has a range (`#L40-80`) and the read is not `full`. */
      content: string;
      /**
       * Refs with a line range only: the range (1-based, inclusive) and the file's line count.
       * Lines past `total` do not exist: a range that runs past the end returns the lines there are.
       */
      lines?: { start: number; end: number; total: number };
    }
  | { ref: Ref; path: string; state: "binary"; size: number }
  | { ref: Ref; path: string; state: "missing" };

export type ArtifactKind = "markdown" | "sheet" | "html" | "canvas" | "design" | "site";
export type ArtifactAuthor = "agent" | "user";

/** An artifact as lists show it: everything but its content. */
export interface ArtifactSummary {
  id: string;
  /** Its readable key, `SLT-A3`: the name to call it by. Every tool takes it in place of the id. */
  key: string | null;
  projectId: string;
  /** The item it is attached to, if any. */
  item: { id: string; key: string | null; title: string } | null;
  kind: ArtifactKind;
  title: string;
  /** The current revision's number; the first is 1. */
  revision: number;
  /** Who wrote the current revision. */
  author: ArtifactAuthor;
  /** The content's size in bytes. */
  size: number;
  createdAt: string;
  updatedAt: string;
}

export interface Artifact extends ArtifactSummary {
  content: string;
  /** The cards that point to it with an artifact ref (besides `item`, the one it is attached to), oldest ref first. */
  referencedBy: { id: string; key: string | null; projectId: string; title: string; status: string }[];
  /**
   * In the answer to ops with `madeTo`: the cells they were made to that someone else wrote since that revision, with the
   * value there was (left out when the history no longer has it).
   */
  over?: { opId?: string; row: number; column: string; author: ArtifactAuthor; value?: SheetCell }[];
  /**
   * In the same answer: how the sheet their author has, those ops made, differs from this one. The next ops, numbered on
   * theirs, go with it and this revision as `madeTo`. Left out when they are the same; null when it is not known.
   */
  view?: SheetView | null;
}

/** One kept revision of an artifact, without its content. */
export interface ArtifactRevision {
  revision: number;
  /** What it was then: an artifact's kind can change. */
  kind: ArtifactKind;
  title: string;
  author: ArtifactAuthor;
  note: string | null;
  size: number;
  createdAt: string;
}

/** An issue as the inbox lists it: a report filed into a project, not an item until it is accepted. Its texts are its reporter's. */
export interface IssueSummary {
  id: string;
  /** Its readable key, `SLT-I3`, accepted in place of the id. */
  key: string | null;
  projectId: string;
  title: string;
  hasDetails: boolean;
  state: IssueState;
  /** Who filed it first: an agent's or an app's name, as it gave it. */
  reporter: string;
  /** The directory it was filed from, and the project that was in; null when not given. */
  from: { cwd: string; project: { id: string; key: string | null; name: string } | null } | null;
  fingerprint: string | null;
  /** How many times it was reported. */
  count: number;
  /**
   * accepted: the item it became; duplicate: the item it repeats (null once that was deleted). On an open issue, the
   * item that was done when it was reported again.
   */
  item: { id: string; key: string | null; title: string; status: string; done: boolean } | null;
  createdAt: string;
  /** When it last became open: filed, or opened again. */
  openedAt: string;
  lastSeenAt: string;
  closedAt: string | null;
}

export interface Issue extends IssueSummary {
  details: string | null;
}

/** What filing did: a new issue, one more of one that is there, or a closed one open again because its item is done or gone. */
export interface FiledIssue extends Issue {
  outcome: "filed" | "repeated" | "reopened";
}

export interface IssueList {
  /** How many are open and closed, whichever are listed. */
  open: number;
  closed: number;
  /** Open ones newest first, then closed ones, last closed first. */
  issues: IssueSummary[];
}

export interface TriagedIssue {
  issue: Issue;
  /** accept only: the item it is now. */
  item?: ItemDetail;
}

/** What deciding on several issues at once did. */
export interface TriagedIssues {
  /** Those it dismissed or opened again: reopening exactly these undoes a dismissal. */
  issues: { id: string; key: string | null }[];
  /** Those it left as they were, since another decision (or this one) was made already. Null: there is no such issue any more. */
  left: { id: string; key: string | null; state: IssueState | null }[];
  /** How many the project has now. */
  open: number;
  closed: number;
}

/** Who wrote something, as slate was told: a claim, not proof. */
export interface Author {
  /** The user in slate's page, or an agent over MCP. Null when slate was not told, as by the CLI or another HTTP client. */
  by: "user" | "agent" | null;
  /** The name they gave. */
  name: string | null;
  /** The program an agent wrote it with, by the name that program gives itself. */
  client: string | null;
}

/** One message of an item's thread, or of a project's. It is never edited. */
export interface Message {
  id: string;
  /** Its readable key, `SLT-M3`, accepted in place of the id. */
  key: string | null;
  projectId: string;
  /** Null for a message on the project itself. */
  itemId: string | null;
  kind: MessageKind;
  /** A note's or a question's words; null for a handoff. */
  text: string | null;
  handoff: { done: string; left: string; watchOut: string | null; branch: string | null; commit: string | null } | null;
  /** Questions only: who should answer, and how it was settled; open while `resolved` is null. */
  question: { to: "user" | "agent"; resolved: { at: string; answer: string | null; author: Author } | null } | null;
  author: Author;
  createdAt: string;
}

/** An item's thread in short, for whoever picks the item up. */
export interface ItemThread {
  count: number;
  openQuestions: number;
  /** The last handoff. */
  handoff: Message | null;
  /** The questions still open, oldest first, at most MAX_THREAD_QUESTIONS of them. */
  questions: Message[];
}

/** A whole thread, oldest first. */
export interface MessageList {
  item: { id: string; key: string | null; title: string };
  openQuestions: number;
  /** How many more times the item may wake an agent that waits on it; null while the user has not turned that on. */
  wakes: number | null;
  messages: Message[];
}

/** A project's own messages, those on no item, oldest first. */
export interface ProjectMessageList {
  project: { id: string; key: string | null; name: string };
  openQuestions: number;
  messages: Message[];
}

/** A message whose text may stop short: `cut` says so, and reading it by its key gives the rest. */
export interface ShortMessage extends Message {
  cut?: true;
}

/** What is current of a project's own messages, for whoever starts work there. */
export interface ProjectNews {
  /** All there are, old ones too. */
  count: number;
  /** The newest notes of the last NEWS_DAYS days, oldest first, at most MAX_NEWS of them. */
  notes: ShortMessage[];
  /** The open questions to an agent, however old, oldest first, at most MAX_NEWS of them; `openQuestions` counts them all. */
  questions: ShortMessage[];
  openQuestions: number;
}

/** What a wait came to: nothing `arrived` when its time was up. */
export interface Waited {
  item: { id: string; key: string | null; title: string };
  /** What is there to read, not what it says. */
  arrived: { kind: ArrivalKind; key: string }[];
  /** Where the next wait goes on. */
  after: number;
  wakes: number;
}

/** An open question to the user, with where it was asked. */
export interface WaitingQuestion extends Message {
  /** Null when it was asked on the project itself. */
  item: { id: string; key: string | null; title: string } | null;
  project: { id: string; key: string | null; name: string };
}

/** One thing a review found wrong. */
export interface Finding {
  /** `SLT-R12.3`: its review's key (or id), and its number there. */
  key: string;
  severity: Severity;
  file: string | null;
  line: number | null;
  text: string;
  state: FindingState;
  /** Null while it is open. `duplicateOf` is the key of the finding it repeats, whose state says how it goes. */
  settled: { at: string; commit: string | null; reason: string | null; duplicateOf: string | null; author: Author } | null;
}

/** What became of a finding, without what it says. */
export type SettledFinding = Pick<Finding, "key" | "state" | "settled">;

/** Filed; still being written; or started long ago and never filed. */
export type ReviewState = "filed" | "writing" | "abandoned";

/** A review as others see it before they may read it. */
export interface ReviewSummary {
  id: string;
  /** Its readable key, `SLT-R12`, accepted in place of the id. */
  key: string | null;
  itemId: string;
  commit: string;
  branch: string | null;
  /** The item's reviews of one commit are a round. */
  round: number;
  /** Whether it read the latest commit slate knows of. */
  current: boolean;
  state: ReviewState;
  /** `name` is always given. */
  author: Author;
  createdAt: string;
  filedAt: string | null;
  /** True when what it says is held back: others of its round are being written. */
  withheld?: true;
}

export interface Review extends ReviewSummary {
  /** These are null, and the findings none, until it is filed, and while it is withheld. */
  verdict: Verdict | null;
  summary: string | null;
  findings: Finding[];
}

/** The commit reviews should cover: the tip of the branch, or the last one reviewed when slate cannot read that. */
export interface LatestCommit {
  commit: string;
  branch: string | null;
  /** Whether it is the branch's tip now, not only the last one somebody reviewed. */
  fromBranch: boolean;
}

export interface ReviewList {
  item: { id: string; key: string | null; title: string };
  latest: LatestCommit | null;
  /** Those held back count too. */
  openFindings: number;
  /** Oldest first. */
  reviews: Review[];
}

/** An item's reviews in short. */
export interface ItemReviews {
  count: number;
  latest: LatestCommit;
  /** Those of the latest commit; a verdict that is withheld is null. */
  current: { key: string; author: Author; state: ReviewState; verdict: Verdict | null }[];
  openFindings: number;
}

/** A review just started or filed, with the others of its round: that they are there, not what they say. */
export interface ReviewWithOthers extends Review {
  others: { key: string; author: Author; state: ReviewState }[];
  /** Where its writer can wait from, on an item that allows it. */
  after?: number;
}
