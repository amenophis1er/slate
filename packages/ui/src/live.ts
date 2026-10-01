import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { RoadboardEvent } from "./api";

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
] as const;

function keysFor(e: RoadboardEvent): string[][] {
  const [family] = e.type.split(".");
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
      return [overview, ["board"], ["item"], ["items"]];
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

/**
 * Subscribes to the workspace's SSE stream, or to every workspace's with `"all"` (Home); every
 * event invalidates what it touches, a reconnect refetches everything.
 */
export function useLiveEvents(scope: string | "all" | null): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (!scope) return;
    const invalidate = batcher(qc);
    const source = new EventSource(scope === "all" ? "/api/events" : `/api/events?workspaceId=${encodeURIComponent(scope)}`);
    let dropped = false;
    source.onerror = () => {
      dropped = true;
    };
    source.onopen = () => {
      if (dropped) void qc.invalidateQueries();
      dropped = false;
    };
    const onEvent = (msg: MessageEvent<string>) => invalidate(keysFor(JSON.parse(msg.data) as RoadboardEvent));
    for (const type of TYPES) source.addEventListener(type, onEvent);
    return () => source.close();
  }, [qc, scope]);
}
