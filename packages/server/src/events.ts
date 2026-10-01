import type { RoadboardEvent, Services } from "@roadboard/core";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";

export const KEEPALIVE_MS = 25_000;

/**
 * SSE stream of after-commit core events. `projectId` narrows to one project plus the
 * workspace-wide events that affect it (an inherited status change has no projectId).
 */
export function eventStream(c: Context, services: Services, keepaliveMs = KEEPALIVE_MS) {
  const projectId = c.req.query("projectId");
  const workspaceId = projectId ? services.projects.get(projectId).workspaceId : c.req.query("workspaceId");
  if (workspaceId && !projectId) services.workspaces.get(workspaceId);

  const wanted = (e: RoadboardEvent) => {
    if (projectId) return e.projectId === projectId || (e.projectId === undefined && e.workspaceId === workspaceId);
    return !workspaceId || e.workspaceId === workspaceId;
  };

  return streamSSE(c, async (stream) => {
    const queue: RoadboardEvent[] = [];
    let wake: (() => void) | null = null;
    const notify = () => {
      wake?.();
      wake = null;
    };
    const unsubscribe = services.events.subscribe((e) => {
      if (!wanted(e)) return;
      queue.push(e);
      notify();
    });
    const keepalive = setInterval(() => {
      void stream.write(": keepalive\n\n");
    }, keepaliveMs);
    stream.onAbort(() => {
      clearInterval(keepalive);
      unsubscribe();
      notify();
    });

    await stream.write(": connected\n\n");
    while (!stream.aborted) {
      const event = queue.shift();
      if (event) {
        await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  });
}
