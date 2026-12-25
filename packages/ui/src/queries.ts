import { type QueryClient, queryOptions, replaceEqualDeep, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { tickIn } from "@slate/core/ticks";
import { useMemo, useState } from "react";
import { type Artifact, type Board, type ItemDetail, type ItemPatch, type MoveInput, type Overview, api } from "./api";
import { moveCard, patchCard, placeOf } from "./board";
import { markLocalMove } from "./flip";
import { say } from "./notice";
import { withPin } from "./pins";

export const keys = {
  overview: ["overview"] as const,
  workspaces: ["workspaces"] as const,
  projects: (workspaceId: string) => ["projects", workspaceId] as const,
  project: (id: string) => ["project", id] as const,
  board: (projectId: string) => ["board", projectId] as const,
  architecture: (projectId: string) => ["architecture", projectId] as const,
  artifacts: (projectId: string) => ["artifacts", projectId] as const,
  /** Under the list's key, so an artifact event of the project refetches it too. */
  itemArtifacts: (projectId: string, itemId: string) => ["artifacts", projectId, "\u0000item", itemId] as const,
  artifact: (id: string) => ["artifact", id] as const,
  /** Under the artifact's key, so its events refetch them too. */
  artifactRevisions: (id: string) => ["artifact", id, "\u0000revisions"] as const,
  artifactAt: (id: string, revision: number) => ["artifact", id, "\u0000at", revision] as const,
  /** Under the list's key, so architecture.changed refetches the open view too. */
  architectureView: (projectId: string, name: string) => ["architecture", projectId, name] as const,
  /** Under the list's key, so architecture.changed refetches it. */
  architectureStatus: (projectId: string) => ["architecture", projectId, "\u0000status"] as const,
  /** Under the architecture key, so architecture.changed refetches it; `stamp` changes when the project's commits do. */
  touch: (projectId: string, milestone: string | null | undefined, stamp: string) =>
    ["architecture", projectId, "\u0000touch", milestone === undefined ? "\u0000all" : milestone, stamp] as const,
  /** Like `touch`: the components of one item's commits, refetched when its commits or the model change. */
  itemComponents: (projectId: string, id: string, stamp: string) => ["architecture", projectId, "\u0000item", id, stamp] as const,
  item: (id: string) => ["item", id] as const,
  /** Under the item's key, so invalidating an item (SSE, refresh) refetches its commits too. */
  itemCommits: (id: string) => ["item", id, "commits"] as const,
  /** Likewise its thread. */
  thread: (id: string) => ["item", id, "messages"] as const,
  /** Likewise its reviews. */
  reviews: (id: string) => ["item", id, "reviews"] as const,
  questions: ["questions"] as const,
  /** Under the board's key, so whatever refreshes the board refreshes its commits too. */
  projectCommits: (projectId: string) => ["board", projectId, "commits"] as const,
  /** Likewise under the item's and the board's keys, so a pr ref added or an item reopened shows its status. */
  itemPrs: (id: string) => ["item", id, "prs"] as const,
  projectPrs: (projectId: string) => ["board", projectId, "prs"] as const,
  issues: (projectId: string) => ["issues", projectId] as const,
  issue: (id: string) => ["issue", id] as const,
  search: (workspaceId: string, q: string) => ["items", workspaceId, q] as const,
  workspaceStatuses: (id: string) => ["statuses", id] as const,
  health: ["health"] as const,
  /** Under the health key: no change to a board bears on it. */
  update: ["health", "update"] as const,
  agents: ["agents"] as const,
};

/** The pin changes the server has not answered yet, in the order they were made. */
const pinning: { id: string; pinned: boolean | number }[] = [];

/** An overview read meanwhile (every event asks for one) does not have those changes yet: they are made to it again. */
export const useOverview = () =>
  useQuery({
    queryKey: keys.overview,
    queryFn: async () => {
      const read = await api.overview();
      return pinning.reduce((o, { id, pinned }) => withPin(o, id, pinned), read);
    },
  });

export const useWorkspaces = () => useQuery({ queryKey: keys.workspaces, queryFn: api.workspaces });

export const useProjects = (workspaceId: string | null) =>
  useQuery({ queryKey: keys.projects(workspaceId ?? ""), queryFn: () => api.projects(workspaceId!), enabled: !!workspaceId });

export const useProject = (id: string | null) =>
  useQuery({ queryKey: keys.project(id ?? ""), queryFn: () => api.project(id!), enabled: !!id });

export const useBoard = (projectId: string | null) =>
  useQuery({ queryKey: keys.board(projectId ?? ""), queryFn: () => api.board(projectId!), enabled: !!projectId });

/** The project's docs/architecture views; listing them starts the server's watch of the directory. */
export const useArchitecture = (projectId: string | null) =>
  useQuery({ queryKey: keys.architecture(projectId ?? ""), queryFn: () => api.architecture(projectId!), enabled: !!projectId });


/** The project's artifacts, without their content; artifact events refetch them. */
export const useArtifacts = (projectId: string | null) =>
  useQuery({ queryKey: keys.artifacts(projectId ?? ""), queryFn: () => api.artifacts(projectId!), enabled: !!projectId });

export const useItemArtifacts = (projectId: string, itemId: string) =>
  useQuery({ queryKey: keys.itemArtifacts(projectId, itemId), queryFn: () => api.artifacts(projectId, itemId) });

/**
 * An artifact as it is now. A write's answer is put in its place at once, and a read that began before the write may end
 * after it: the older revision does not replace the newer, or the next edit would be made to a page that is out of date.
 */
export const artifactQuery = (id: string | null) =>
  queryOptions({
    queryKey: keys.artifact(id ?? ""),
    queryFn: () => api.artifact(id!),
    enabled: !!id,
    structuralSharing: (old, next) => (old && (old as Artifact).revision > (next as Artifact).revision ? old : replaceEqualDeep(old, next)),
  });
export const useArtifact = (id: string | null) => useQuery(artifactQuery(id));

/** The artifact's kept revisions, newest first; asked for only while its history is open. */
export const useArtifactRevisions = (id: string, enabled: boolean) => useQuery({ queryKey: keys.artifactRevisions(id), queryFn: () => api.artifactRevisions(id), enabled });

/** The artifact as it was at a kept revision. */
export const useArtifactAt = (id: string, revision: number | null) =>
  useQuery({ queryKey: keys.artifactAt(id, revision ?? 0), queryFn: () => api.artifact(id, revision!), enabled: revision !== null && revision > 0, retry: false });

export const useArchitectureStatus = (projectId: string | null) =>
  useQuery({ queryKey: keys.architectureStatus(projectId ?? ""), queryFn: () => api.architectureStatus(projectId!), enabled: !!projectId });

export const useArchitectureView = (projectId: string, name: string | null) =>
  useQuery({ queryKey: keys.architectureView(projectId, name ?? ""), queryFn: () => api.architectureView(projectId, name!), enabled: !!name });

/** The components a milestone's commits changed; `stamp` is the commit index's fingerprint (see `commitStamp`). */
export const useTouch = (projectId: string, milestone: string | null | undefined, stamp: string) =>
  useQuery({
    queryKey: keys.touch(projectId, milestone, stamp),
    queryFn: () => api.touch(projectId, milestone),
    // While a new commit is read, the same milestone's previous counts stay up; another milestone's never do.
    placeholderData: (prev, query) => (query?.queryKey[1] === projectId && query.queryKey[3] === keys.touch(projectId, milestone, stamp)[3] ? prev : undefined),
  });

export const useItemComponents = (projectId: string, id: string, stamp: string) =>
  useQuery({
    queryKey: keys.itemComponents(projectId, id, stamp),
    queryFn: () => api.itemComponents(id),
    placeholderData: (prev, query) => (query?.queryKey[3] === id ? prev : undefined),
  });

export const useBoards = (projectIds: string[]) =>
  useQueries({ queries: projectIds.map((id) => ({ queryKey: keys.board(id), queryFn: () => api.board(id) })) });

export const useItem = (id: string | null) => useQuery({ queryKey: keys.item(id ?? ""), queryFn: () => api.item(id!), enabled: !!id });

export const useItemCommits = (id: string) => useQuery({ queryKey: keys.itemCommits(id), queryFn: () => api.itemCommits(id) });

/** Every item's commit count and the project's newest commits; polled, since a commit sends no event. */
export const useProjectCommits = (projectId: string | null) =>
  useQuery({
    queryKey: keys.projectCommits(projectId ?? ""),
    queryFn: () => api.projectCommits(projectId!),
    enabled: !!projectId,
    refetchInterval: 30_000,
  });

/** The server answers at once with what it knows: soon again while it is asking GitHub, else at the pace of commits. */
const prInterval = (query: { state: { data?: { pending: boolean } } }) => (query.state.data?.pending ? 1500 : 30_000);

export const useProjectPrs = (projectId: string | null) =>
  useQuery({ queryKey: keys.projectPrs(projectId ?? ""), queryFn: () => api.projectPrs(projectId!), enabled: !!projectId, refetchInterval: prInterval });

export const useItemPrs = (id: string, enabled: boolean) =>
  useQuery({ queryKey: keys.itemPrs(id), queryFn: () => api.itemPrs(id), enabled, refetchInterval: prInterval });

export const useIssues = (projectId: string | null) => useQuery({ queryKey: keys.issues(projectId ?? ""), queryFn: () => api.issues(projectId!), enabled: !!projectId });
export const useThread = (itemId: string) => useQuery({ queryKey: keys.thread(itemId), queryFn: () => api.messages(itemId) });
export const useReviews = (itemId: string) => useQuery({ queryKey: keys.reviews(itemId), queryFn: () => api.reviews(itemId) });
export const useQuestions = (within: { workspaceId?: string; projectId?: string }) => useQuery({ queryKey: [...keys.questions, within], queryFn: () => api.questions(within) });
export const useIssue = (id: string) => useQuery({ queryKey: keys.issue(id), queryFn: () => api.issue(id) });

export const useSearch = (workspaceId: string | null, q: string) =>
  useQuery({
    queryKey: keys.search(workspaceId ?? "", q),
    queryFn: () => api.searchItems({ workspaceId: workspaceId!, q, includeDone: true, limit: 20 }),
    enabled: !!workspaceId && q.trim().length > 0,
    placeholderData: (prev) => prev,
  });

/** Applies `change` to a cached board now and returns a function that puts it back. */
async function optimistic(qc: QueryClient, projectId: string, change: (b: Board) => Board): Promise<() => void> {
  await qc.cancelQueries({ queryKey: keys.board(projectId) });
  const before = qc.getQueryData<Board>(keys.board(projectId));
  if (before) qc.setQueryData(keys.board(projectId), change(before));
  return () => qc.setQueryData(keys.board(projectId), before);
}

export interface MoveVars extends MoveInput {
  id: string;
  projectId: string;
  status: string;
  /** Only while it still is in this column. */
  from?: string;
}

export function useMoveItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, projectId: _, from, ...move }: MoveVars) => (from === undefined ? api.moveItem(id, move) : api.moveItemFrom(id, from, move)),
    onMutate: async ({ id, projectId, status, position, after, before }) => {
      markLocalMove(id);
      const shown = qc.getQueryData<Board>(keys.board(projectId));
      const from = shown && placeOf(shown, id);
      return { from, rollback: await optimistic(qc, projectId, (b) => moveCard(b, id, status, { position, after, before })) };
    },
    onError: (_err, _vars, ctx) => ctx?.rollback(),
    onSuccess: ({ warning, ...item }, _vars, ctx) => {
      qc.setQueryData<ItemDetail>(keys.item(item.id), item);
      if (warning) say({ text: `${item.key ?? item.title} is done, but ${warning}.`, itemId: item.id, ...(ctx.from && { undo: { projectId: item.projectId, from: ctx.from, to: item.status, revision: item.revision } }) });
    },
    onSettled: (_d, _e, { projectId, id }) => {
      void qc.invalidateQueries({ queryKey: keys.board(projectId) });
      void qc.invalidateQueries({ queryKey: keys.item(id) });
    },
  });
}

export interface UpdateVars extends ItemPatch {
  /** The details that new ones were written from. */
  seen?: string;
  id: string;
  projectId: string;
}

/** The details being saved, by item: the page shows them already, so a point is ticked in them only once they are there. */
const saving = new Map<string, Promise<unknown>>();

export function useUpdateItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, projectId: _, seen, ...patch }: UpdateVars) => {
      if (seen === undefined) return api.updateItem(id, patch);
      const save = api.saveDetails(id, { ...patch, seen });
      const settled = save.catch(() => undefined).then(() => void (saving.get(id) === settled && saving.delete(id)));
      saving.set(id, settled);
      return save;
    },
    onMutate: async ({ id, projectId, expectedRevision: _, seen: _s, ...patch }) => {
      await qc.cancelQueries({ queryKey: keys.item(id), exact: true });
      const before = qc.getQueryData<ItemDetail>(keys.item(id));
      if (before) qc.setQueryData(keys.item(id), { ...before, ...patch });
      const { details: _d, ...summary } = patch;
      const rollbackBoard = await optimistic(qc, projectId, (b) => patchCard(b, id, summary));
      return {
        rollback: () => {
          qc.setQueryData(keys.item(id), before);
          rollbackBoard();
        },
      };
    },
    onError: (_err, _vars, ctx) => ctx?.rollback(),
    onSuccess: (item) => qc.setQueryData(keys.item(item.id), item),
    onSettled: (_d, _e, { projectId }) => {
      void qc.invalidateQueries({ queryKey: keys.board(projectId) });
      void qc.invalidateQueries({ queryKey: keys.project(projectId) });
    },
  });
}

/** Pins a project (at the end, or at a place in the list) or unpins it. The list shows it at once, one change after another. */
export function usePinProject() {
  const qc = useQueryClient();
  return useMutation({
    scope: { id: "pins" },
    mutationFn: ({ id, pinned }: { id: string; pinned: boolean | number }) => api.updateProject(id, { pinned }),
    onMutate: async (change) => {
      pinning.push(change);
      await qc.cancelQueries({ queryKey: keys.overview });
      qc.setQueryData<Overview>(keys.overview, (o) => o && withPin(o, change.id, change.pinned));
    },
    // The server has the last word, also on a change it refused.
    onSettled: (_d, _e, change) => {
      pinning.splice(pinning.indexOf(change), 1);
      void qc.invalidateQueries({ queryKey: keys.overview });
    },
  });
}

/**
 * An item's details with the ticks made in them at once, and what makes one: saved one after the other, each to the
 * details as they are by then. Those not saved yet are made again to whatever details are read meanwhile.
 */
export function useDetailTicks(item: ItemDetail, onError: (err: Error) => void): { details: string; tick: (line: number) => void } {
  const qc = useQueryClient();
  const [pending, setPending] = useState<{ seen: string; line: number }[]>([]);
  const save = useMutation({
    scope: { id: `tick-${item.id}` },
    mutationFn: async ({ seen, line }: { seen: string; line: number }) => {
      await saving.get(item.id);
      return api.tickDetails(item.id, seen, line);
    },
    onSuccess: (saved) => qc.setQueryData<ItemDetail>(keys.item(item.id), (now) => (now && now.revision > saved.revision ? now : saved)),
    onError: (err) => {
      onError(err);
      void qc.invalidateQueries({ queryKey: keys.item(item.id) });
    },
    onSettled: (_d, _e, made) => setPending((all) => all.filter((t) => t !== made)),
  });
  const details = useMemo(
    () =>
      pending.reduce((text, { seen, line }) => {
        const next = tickIn(text, seen, line);
        return "content" in next ? next.content : text;
      }, item.details ?? ""),
    [item.details, pending],
  );
  const tick = (line: number) => {
    // As in documents: a box whose task cannot be found in the text, such as a second one on its line, does nothing.
    if ("missing" in tickIn(details, details, line)) return;
    const made = { seen: details, line };
    setPending((all) => [...all, made]);
    save.mutate(made);
  };
  return { details, tick };
}

/** Mutations whose effect is best seen by refetching what is on screen. */
export function useRefreshingMutation<A, R>(fn: (args: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "health" }),
  });
}
