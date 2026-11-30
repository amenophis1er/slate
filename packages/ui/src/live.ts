import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { SlateEvent } from "./api";

const TYPES = [
  "item.created",
  "item.updated",
  "item.moved",
  "item.deleted",
  "ref.added",
  "ref.removed",
  "link.added",
  "link.removed",
  "statuses.changed",
  "project.created",
  "project.updated",
  "project.deleted",
  "workspace.created",
  "workspace.updated",
  "workspace.deleted",
  "architecture.changed",
  "artifact.created",
  "artifact.updated",
  "artifact.deleted",
] as const;

function keysFor(e: SlateEvent): string[][] {
  const [family] = e.type.split(".");
  // A file in docs/architecture changed: only that project's views.
  if (family === "architecture") return [["architecture", e.projectId ?? e.id]];
  // An artifact was written: the project's lists and the open document. Nothing on a board shows artifacts.
  if (family === "artifact") return [["artifacts", e.projectId ?? ""], ["artifact", e.id]];
  // Every event can change a count or the next item on Home.
  const overview = ["overview"];
  switch (family) {
    case "workspace":
      return [overview, ["workspaces"], ["projects"], ["statuses"]];
    case "project":
      return [overview, ["projects"], ["project", e.id], ["board", e.id]];
    case "statuses":
      return [overview, ["project"], ["board"], ["statuses"], ["item"]];
    default:
      // Blocked flags cross projects, so every board and open item may change.
      // (An artifact names its item: a renamed or deleted one shows there.)
      return [overview, ["board"], ["item"], ["items"], ["artifacts"], ["artifact"]];
  }
}

function batcher(qc: QueryClient) {
  const pending = new Map<string, string[]>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  return (queryKeys: string[][]) => {
    for (const key of queryKeys) pending.set(key.join("\u0000"), key);
    timer ??= setTimeout(() => {
      timer = null;
      const batch = [...pending.values()];
      pending.clear();
      for (const queryKey of batch) void qc.invalidateQueries({ queryKey });
    }, 30);
  };
}

/** Whether the page has had a stream open before: only the first one starts from data just fetched. */
let opened = false;

/**
 * Subscribes to the workspace's SSE stream, or to every workspace's with `"all"` (Home); every
 * event invalidates what it touches. A stream that opens after the first refetches everything: what
 * happened while none was open (a dropped connection, or the moment between two scopes) was missed.
 */
export function useLiveEvents(scope: string | "all" | null): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (!scope) return;
    const invalidate = batcher(qc);
    const source = new EventSource(scope === "all" ? "/api/events" : `/api/events?workspaceId=${encodeURIComponent(scope)}`);
    source.onopen = () => {
      if (opened) void qc.invalidateQueries();
      opened = true;
    };
    const onEvent = (msg: MessageEvent<string>) => invalidate(keysFor(JSON.parse(msg.data) as SlateEvent));
    for (const type of TYPES) source.addEventListener(type, onEvent);
    return () => source.close();
  }, [qc, scope]);
}
