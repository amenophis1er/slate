import { tickIn, withTicksOf } from "@slate/core/ticks";
import { leaving, Unreachable } from "./inOrder";
import type {
  DesignOp,
  SheetOp,
  FindingState,
  ReviewList,
  Message,
  MessageList,
  WaitingQuestion,
  Artifact,
  ArtifactKind,
  ArtifactRevision,
  ArtifactSummary,
  ArchitectureStatus,
  ArchitectureView,
  Board,
  ItemCommit,
  ItemDetail,
  ItemPrs,
  ItemTouch,
  Item,
  Issue,
  IssueList,
  TriagedIssue,
  TriagedIssues,
  Link,
  MilestoneTouch,
  LinkKind,
  Overview,
  Placement,
  ProjectCommits,
  ProjectDetail,
  ProjectPrs,
  Project,
  Ref,
  RefContent,
  RefType,
  ScanCandidate,
  Status,
  StatusInput,
  WorkspaceWithCounts,
  Workspace,
} from "@slate/core";

export type {
  ArchRun,
  Design,
  DesignFrame,
  DesignOp,
  Sheet,
  SheetCell,
  SheetColumn,
  SheetColumnType,
  SheetOp,
  Author,
  Finding,
  Review,
  ReviewList,
  Message,
  MessageList,
  WaitingQuestion,
  Artifact,
  ArtifactKind,
  ArtifactRevision,
  ArtifactSummary,
  ArchitectureStatus,
  ArchitectureView,
  Board,
  BoardColumn,
  CommitInfo,
  ProjectCommit,
  ItemCommit,
  ItemCommitSummary,
  ItemDetail,
  ItemSummary,
  ItemPrs,
  ItemTouch,
  ItemTouchedComponent,
  Item,
  ItemIssue,
  Issue,
  IssueList,
  IssueSummary,
  TriagedIssue,
  TriagedIssues,
  LinkKind,
  MilestoneTouch,
  MilestoneTouchedComponent,
  LinkedItem,
  Overview,
  OverviewProject,
  OverviewWorkspace,
  ProjectCommits,
  ProjectDetail,
  ProjectPrs,
  PrStatus,
  ProjectRecentCommit,
  Project,
  Ref,
  RefContent,
  RefType,
  SlateEvent,
  ScanCandidate,
  Status,
  StatusInput,
  FindingState,
  StatusKind,
  WorkspaceWithCounts,
  Workspace,
} from "@slate/core";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

/** The bytes of the requests out that outlive the page: a browser holds 64 KB of them in all, and refuses what goes over. */
let outliving = 0;
const OUTLIVING_MAX = 60_000;

/**
 * `fetch`, for a write that may be made as the page is left: it then outlives the page if the browser has room for it;
 * else it goes as any other, and may still arrive before the page is gone. One that fails is not sent again here: a page
 * going away fails those that arrive too, and changes to rows would be made twice (see SaveQueue, and `write` of saves.ts).
 */
async function send(url: string, init: RequestInit, text: string | null): Promise<Response> {
  const size = leaving && text !== null ? new Blob([text]).size : 0;
  if (size === 0 || outliving + size > OUTLIVING_MAX) return fetch(url, init);
  outliving += size;
  let out = true;
  const ended = () => {
    if (out) outliving -= size;
    out = false;
  };
  // At once when it is cut short: the save that takes its place is sent in the same moment.
  init.signal?.addEventListener("abort", ended);
  try {
    return await fetch(url, { ...init, keepalive: true });
  } finally {
    ended();
  }
}

/**
 * The writes on their way, and when the last to fail did: a page is not reloaded before they are answered. Those sent
 * with a signal are a queue's, which sends them again itself (saves.ts); and which frame is on show is no change.
 */
export const writes = { pending: 0, failedAt: 0 };

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  if (method === "GET" || signal || path === "/update" || path.endsWith("/focus")) return reach<T>(method, path, body, signal);
  writes.pending++;
  try {
    return await reach<T>(method, path, body);
  } catch (err) {
    writes.failedAt = Date.now();
    throw err;
  } finally {
    writes.pending--;
  }
}

async function reach<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  try {
    return await answer<T>(method, path, body, signal);
  } catch (err) {
    // What a browser throws when no connection is made, or it breaks before the whole answer is in.
    throw err instanceof TypeError ? new Unreachable(err.message) : err;
  }
}

async function answer<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const text = body === undefined ? null : JSON.stringify(body);
  // Past the browser's cache, which makes a read wait for a write of the same address to be answered.
  const res = await send(`/api${path}`, { method, headers: text === null ? {} : { "content-type": "application/json" }, body: text, signal: signal ?? null, cache: "no-store" }, text);
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
  if (!res.ok) {
    const error = (data as { error?: { code: string; message: string; data?: unknown } }).error;
    // A proxy before slate, with no slate behind it.
    if (!error && [502, 503, 504].includes(res.status)) throw new Unreachable(res.statusText || `HTTP ${res.status}`);
    throw new ApiError(res.status, error?.code ?? "http_error", error?.message ?? res.statusText, error?.data);
  }
  return data as T;
}

const qs = (params: Record<string, string | number | boolean | undefined>) => {
  const entries = Object.entries(params).filter((e): e is [string, string | number | boolean] => e[1] !== undefined && e[1] !== "");
  return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)]))}` : "";
};

export interface ItemPatch {
  title?: string;
  details?: string | null;
  milestone?: string | null;
  priority?: number;
  tags?: string[];
  expectedRevision?: number;
}

export interface MoveInput extends Placement {
  status?: string;
  expectedRevision?: number;
  /** Done destinations only: the sha that completed the item, attached as a commit ref. */
  commit?: string;
}

/** What becomes of an issue; `status` and a place are for accept, `itemId` for duplicate. */
export type TriageInput = ({ action: "accept"; status: string } & Placement) | { action: "duplicate"; itemId: string } | { action: "dismiss" } | { action: "reopen" };

export interface NewItem extends Placement {
  projectId: string;
  title: string;
  status?: string;
}

export interface Health {
  ok: boolean;
  version: string;
  /** The server's own port; absent on older servers. */
  port?: number;
  schemaVersion: number;
  pid: number;
  uptime: number;
  /** Set by servers that check for releases; absent on older ones. */
  updateAvailable?: boolean;
  latestVersion?: string;
  /** The browser that draws HTML frames for agents, null when there is none; absent on older servers. */
  browser?: { name: string; path: string } | null;
  /** The path set for it, when no program is there. */
  browserSetTo?: string | null;
}

/** Which version runs, whether there is a newer one, and how the last update went. */
export interface UpdateInfo {
  version: string;
  /** The version on disk: another than `version` until the server is restarted. */
  installed: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  run: { id: string; from: string; to: string; state: "running" | "done" | "failed"; startedAt: string; finishedAt: string | null; error: string | null } | null;
  /** The file with what the update printed. */
  log?: string;
}

/** What the slate MCP server offers, and how Claude Code on this machine reaches it. */
export interface AgentsInfo {
  tools: { name: string; description: string; readOnly: boolean; destructive: boolean }[];
  prompts: { name: string; title: string; description: string; args: string[] }[];
  claude: { plugin: boolean; mcp: boolean };
}

export const api = {
  health: () => request<Health>("GET", "/health"),
  update: () => request<UpdateInfo>("GET", "/update"),
  /** Installs the newer version; `steps` when slate cannot do it itself here. */
  startUpdate: () => request<{ started: true; run: UpdateInfo["run"] } | { started: false; steps: string[] }>("POST", "/update"),
  /** An artifact's PDF, made by the server's browser, under the name the server gives it, and what it says is missing from it, if anything. */
  artifactPdf: async (id: string, query: string): Promise<{ file: File; note: string | null }> => {
    const res = await fetch(`/api/artifacts/${encodeURIComponent(id)}/pdf${query}`);
    if (res.ok) {
      const header = res.headers.get("content-disposition") ?? "";
      const name = /filename\*=UTF-8''(\S+)/.exec(header)?.[1] ?? /filename="([^"]+)"/.exec(header)?.[1];
      return { file: new File([await res.blob()], name ? decodeURIComponent(name) : `${id}.pdf`, { type: "application/pdf" }), note: decodeURIComponent(res.headers.get("slate-note") ?? "") || null };
    }
    const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(res.status, body?.error?.code ?? "http", body?.error?.message ?? `the server answered ${res.status}`);
  },
  agents: () => request<AgentsInfo>("GET", "/agents"),

  overview: () => request<Overview>("GET", "/overview"),

  workspaces: () => request<WorkspaceWithCounts[]>("GET", "/workspaces"),
  createWorkspace: (body: { name: string; rootPath: string }) => request<Workspace>("POST", "/workspaces", body),
  updateWorkspace: (id: string, body: { name?: string; rootPath?: string }) => request<Workspace>("PATCH", `/workspaces/${id}`, body),
  /** `keptFolders`: slate's folders of projects without a repository that stay, as there are files in them. */
  deleteWorkspace: (id: string) => request<{ ok: true; keptFolders?: string[] }>("DELETE", `/workspaces/${id}`),
  scanWorkspace: (id: string) => request<ScanCandidate[]>("POST", `/workspaces/${id}/scan`),
  workspaceStatuses: (id: string) => request<Status[]>("GET", `/workspaces/${id}/statuses`),
  setWorkspaceStatuses: (id: string, statuses: StatusInput[], remap?: Record<string, string>) =>
    request<Status[]>("PUT", `/workspaces/${id}/statuses`, { statuses, remap }),

  projects: (workspaceId: string) => request<Project[]>("GET", `/projects${qs({ workspaceId, includeArchived: true })}`),
  project: (id: string) => request<ProjectDetail>("GET", `/projects/${id}`),
  /** Without a path the project has no repository. */
  createProject: (body: { workspaceId: string; name: string; path?: string }) => request<ProjectDetail>("POST", "/projects", body),
  updateProject: (
    id: string,
    body: { name?: string; path?: string; key?: string; gitTransitions?: boolean; artifactCdns?: boolean; roadmapFile?: string | null; archAuto?: boolean; description?: string | null; milestones?: string[]; remap?: Record<string, string | null>; archived?: boolean; pinned?: boolean | number },
  ) => request<ProjectDetail>("PATCH", `/projects/${id}`, body),
  deleteProject: (id: string) => request<{ ok: true; keptFolder?: string }>("DELETE", `/projects/${id}`),
  setProjectStatuses: (id: string, statuses: StatusInput[], remap?: Record<string, string>) =>
    request<Status[]>("PUT", `/projects/${id}/statuses`, { statuses, remap }),
  board: (id: string) => request<Board>("GET", `/projects/${id}/board?includeDone=true`),
  architecture: (id: string) => request<ArchitectureView[]>("GET", `/projects/${id}/architecture`),
  /** Whether components.json follows facts.json. */
  architectureStatus: (id: string) => request<ArchitectureStatus>("GET", `/projects/${id}/architecture-status`),
  /** The view's markdown. */
  /** Says which frame of a design is open on its own (null: none), for agents asked about "this one". */
  /** The SVG with its Google Fonts inlined, when the artifact's project loads from CDNs. */
  inlineFonts: (id: string, svg: string) => request<{ svg: string }>("POST", `/artifacts/${id}/fonts`, { svg }).then((r) => r.svg),
  focusFrame: (id: string, frame: string | null, selection: { path: string; name: string; kind: string; markup: string } | null = null) =>
    request<{ focus: unknown }>("POST", `/artifacts/${id}/focus`, { frame, selection }),
  /** The personal space (artifacts that belong to no repository), or null while it has not been made. */
  personal: () => request<{ project: ProjectDetail | null }>("GET", "/personal"),
  /** The personal space, made now if it is not there yet. */
  openPersonal: () => request<{ project: ProjectDetail }>("POST", "/personal"),
  createArtifact: (projectId: string, body: { kind: ArtifactKind; title: string; content: string }) =>
    request<Artifact>("POST", `/projects/${projectId}/artifacts`, { ...body, author: "user" }),
  /** The project's artifacts (or one item's), most recently changed first, without their content. */
  artifacts: (projectId: string, itemId?: string) => request<ArtifactSummary[]>("GET", `/projects/${projectId}/artifacts${itemId ? `?itemId=${encodeURIComponent(itemId)}` : ""}`),
  artifact: (id: string, revision?: number) => request<Artifact>("GET", `/artifacts/${id}${revision ? `?revision=${revision}` : ""}`),
  updateArtifact: (id: string, patch: { title?: string; kind?: ArtifactKind; content?: string; ops?: (SheetOp | DesignOp)[]; itemId?: string | null; expectedRevision?: number; madeTo?: number; opIds?: string[]; view?: Artifact["view"]; expectedKind?: ArtifactKind; note?: string; burst?: boolean | number }, signal?: AbortSignal) =>
    request<Artifact>("PATCH", `/artifacts/${id}`, patch, signal),
  deleteArtifact: (id: string) => request<{ ok: true }>("DELETE", `/artifacts/${id}`),
  artifactRevisions: (id: string) => request<ArtifactRevision[]>("GET", `/artifacts/${id}/revisions`),
  /** To another project (it takes that project's next key), and onto one of its items, or none. */
  moveArtifact: (id: string, to: { projectId: string; itemId: string | null }) => request<Artifact>("POST", `/artifacts/${id}/move`, to),
  restoreArtifact: (id: string, revision: number, signal?: AbortSignal) => request<Artifact>("POST", `/artifacts/${id}/restore`, { revision }, signal),
  /** Generate the views now (the tab's Generate button); 409 when the project is not TypeScript or JavaScript. */
  generateArchitecture: (id: string) => request<ArchitectureStatus & { queued: boolean }>("POST", `/projects/${id}/architecture-generate`),
  architectureView: (id: string, name: string) => request<string>("GET", `/projects/${id}/architecture/${encodeURIComponent(name)}`),

  searchItems: (params: { workspaceId?: string; projectId?: string; q?: string; includeDone?: boolean; limit?: number }) =>
    request<Item[]>("GET", `/items${qs(params)}`),
  item: (id: string) => request<ItemDetail>("GET", `/items/${id}`),
  createItem: (body: NewItem) => request<ItemDetail>("POST", "/items", body),
  updateItem: (id: string, patch: ItemPatch) => request<ItemDetail>("PATCH", `/items/${id}`, patch),
  /** Saves details written from `seen`: when they changed meanwhile by ticks only, those are kept. */
  saveDetails: async (id: string, { seen, ...patch }: ItemPatch & { seen: string }) => {
    const written = patch.details ?? "";
    for (;;) {
      try {
        return await request<ItemDetail>("PATCH", `/items/${id}`, patch);
      } catch (err) {
        if (!(err instanceof ApiError) || err.code !== "conflict") throw err;
        const now = await request<ItemDetail>("GET", `/items/${id}`);
        const details = withTicksOf(written, seen, now.details ?? "");
        if (details === null) throw err;
        patch = { ...patch, details: details || null, expectedRevision: now.revision };
      }
    }
  },
  /** Ticks or unticks the task on `line` of the details as they were seen, wherever it is by now; fails when that is not certain. */
  tickDetails: async (id: string, seen: string, line: number) => {
    for (;;) {
      const now = await request<ItemDetail>("GET", `/items/${id}`);
      const next = tickIn(now.details ?? "", seen, line);
      if ("missing" in next) throw new Error(`The details changed meanwhile, and ${next.missing}, so that box was not changed.`);
      if (next.content === (now.details ?? "")) return now;
      try {
        return await request<ItemDetail>("PATCH", `/items/${id}`, { details: next.content, expectedRevision: now.revision });
      } catch (err) {
        if (!(err instanceof ApiError) || err.code !== "conflict") throw err;
      }
    }
  },
  moveItem: (id: string, move: MoveInput) => request<ItemDetail>("POST", `/items/${id}/move`, move),
  /** Moves an item only while it still is in the column `from`, whatever else changes on it meanwhile. */
  moveItemFrom: async (id: string, from: string, move: MoveInput) => {
    for (;;) {
      const now = await request<ItemDetail>("GET", `/items/${id}`);
      if (now.status !== from) throw new Error("it was moved elsewhere just now");
      try {
        return await request<ItemDetail>("POST", `/items/${id}/move`, { ...move, expectedRevision: now.revision });
      } catch (err) {
        if (!(err instanceof ApiError) || err.code !== "conflict") throw err;
      }
    }
  },
  deleteItem: (id: string) => request<{ ok: true }>("DELETE", `/items/${id}`),
  itemCommits: (id: string) => request<ItemCommit[]>("GET", `/items/${id}/commits`),
  projectCommits: (projectId: string) => request<ProjectCommits>("GET", `/projects/${projectId}/commits?recent=5`),
  /** The status of pull requests, as far as the server knows it yet (see `pending`). */
  itemPrs: (id: string) => request<ItemPrs>("GET", `/items/${id}/prs`),
  projectPrs: (projectId: string) => request<ProjectPrs>("GET", `/projects/${projectId}/prs`),
  /** The architecture components the item's commits changed. */
  itemComponents: (id: string) => request<ItemTouch>("GET", `/items/${id}/components`),
  /** The components a milestone's commits changed: null for items without a milestone, undefined for every item. */
  touch: (projectId: string, milestone: string | null | undefined) =>
    request<MilestoneTouch>("GET", `/projects/${projectId}/touch${milestone === undefined ? "" : `?milestone=${encodeURIComponent(milestone ?? "")}`}`),

  /** Every issue of the project, open and closed: both are bounded, and the page shows how many there are of each. */
  issues: (projectId: string) => request<IssueList>("GET", `/projects/${projectId}/issues?state=all`),
  issue: (id: string) => request<Issue>("GET", `/issues/${encodeURIComponent(id)}`),
  triageIssue: (id: string, decision: TriageInput) => request<TriagedIssue>("POST", `/issues/${id}/triage`, decision),
  triageIssues: (projectId: string, decision: { action: "dismiss" | "reopen"; issues: string[] }) => request<TriagedIssues>("POST", `/projects/${projectId}/issues/triage`, decision),

  /** An item's thread: at most 500 messages, all of them, oldest first. */
  messages: (itemId: string) => request<MessageList>("GET", `/items/${itemId}/messages`),
  postMessage: (itemId: string, body: { kind: "note" | "question"; text: string }) => request<Message>("POST", `/items/${itemId}/messages`, body),
  allowWakes: (itemId: string, wakes: number) => request<{ wakes: number | null }>("PUT", `/items/${itemId}/wakes`, { wakes }),
  resolveQuestion: (id: string, answer?: string) => request<Message>("POST", `/messages/${id}/resolve`, answer === undefined ? {} : { answer }),
  deleteMessage: (id: string) => request<{ ok: true }>("DELETE", `/messages/${id}`),
  /** An item's reviews, oldest first, and of what is held back between reviewers nothing: the user sees it all. */
  reviews: (itemId: string) => request<ReviewList>("GET", `/items/${itemId}/reviews?all=true`),
  settleFindings: (findings: { finding: string; state: FindingState; reason?: string; of?: string }[]) => request<unknown>("POST", "/findings/settle", { findings }),
  deleteReview: (id: string) => request<{ ok: true }>("DELETE", `/reviews/${id}`),
  /** The open questions to the user, in every project, one workspace's or one project. */
  questions: (within: { workspaceId?: string; projectId?: string }) => request<{ count: number; questions: WaitingQuestion[] }>("GET", `/questions${qs(within)}`),

  addRef: (itemId: string, body: { type: RefType; target: string; label?: string | null }) => request<Ref>("POST", `/items/${itemId}/refs`, body),
  removeRef: (itemId: string, refId: string) => request<{ ok: true }>("DELETE", `/items/${itemId}/refs/${refId}`),
  /** `full`: the whole file even when the ref has a line range (the range still comes back in `lines`). */
  refContent: (itemId: string, refId: string, full = false) => request<RefContent>("GET", `/items/${itemId}/refs/${refId}/content${full ? "?full=true" : ""}`),

  link: (fromId: string, toId: string, kind: LinkKind) => request<Link>("POST", `/items/${fromId}/links`, { toId, kind }),
  unlink: (fromId: string, toId: string, kind: LinkKind) => request<{ ok: true }>("DELETE", `/items/${fromId}/links/${toId}/${kind}`),
};
