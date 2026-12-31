import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { SlateEvent } from "./api";
import { serverBack } from "./inOrder";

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
  "issue.created",
  "issue.updated",
  "item.messages",
  "project.messages",
  "item.reviews",
  "item.wakes",
] as const;

function keysFor(e: SlateEvent): string[][] {
  const [family] = e.type.split(".");
  // A file in docs/architecture changed: only that project's views.
  if (family === "architecture") return [["architecture", e.projectId ?? e.id]];
  // An artifact was written: the project's lists and the open document. Nothing on a board shows artifacts.
  if (family === "artifact") return [["artifacts", e.projectId ?? ""], ["artifact", e.id]];
  // An issue was filed, counted or decided: the project's inbox, the item it is linked to, and the open ones a pin counts. Several decided at once come as one event, with the project's id. The board is as it was.
  if (family === "issue") return [["issues", e.projectId ?? ""], e.id === e.projectId ? ["issue"] : ["issue", e.id], ["item"], ["overview"]];
  // A message was left, answered or deleted: the item's thread, the open questions its card counts, and those to the user, which Home counts. The item is as it was.
  if (e.type === "item.messages") return [["item"], ["board", e.projectId ?? ""], ["questions"], ["overview"], ["stats"]];
  // Likewise on the project itself.
  if (e.type === "project.messages") return [["messages", e.projectId ?? e.id], ["questions"], ["overview"]];
  // A review was started, filed or deleted, or findings settled: the item's reviews, and the open findings its card counts.
  if (e.type === "item.reviews") return [["item"], ["board", e.projectId ?? ""], ["stats"]];
  // It may wake agents more or less often: its thread says so.
  if (e.type === "item.wakes") return [["item"]];
  // An issue names the project it came from and the item it became, and whether that is done.
  const issues = [["issues"], ["issue"]];
  // Every event can change a count or the next item on Home.
  const overview = ["overview"];
  const stats = ["stats"];
  // A question waiting for the user names its item and its project.
  const questions = ["questions"];
  switch (family) {
    case "workspace":
      return [overview, stats, questions, ["workspaces"], ["projects"], ["statuses"]];
    case "project":
      // Its folder may be another now, or its first: what is read from the repository goes with it. So may its key, which its messages carry.
      return [overview, stats, questions, ["projects"], ["project", e.id], ["board", e.id], ["architecture", e.id], ["messages", e.id], ...issues];
    case "statuses":
      return [overview, stats, ["project"], ["board"], ["statuses"], ["item"], ...issues];
    default:
      // Blocked flags cross projects, so every board and open item may change.
      // (An artifact names its item: a renamed or deleted one shows there.)
      return [overview, stats, questions, ["board"], ["item"], ["items"], ["artifacts"], ["artifact"], ...issues];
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
 * One event stream for every slate tab of the browser. A browser keeps at most six connections open to a site over
 * HTTP/1.1, and a stream holds one for as long as the tab is open: with a stream per tab, a seventh tab could not even
 * load, and before that a tab's refetches waited behind the others' streams, so it went stale.
 *
 * So one tab, the holder of a Web Lock, keeps the stream (of every workspace's events) and passes each event to the
 * others on a BroadcastChannel; when it closes, the lock passes to another tab, which opens the stream there. Each
 * tab invalidates what an event touches; a query that is not on show is only marked stale. Where the browser has no
 * locks or channels, each tab keeps its own stream as before.
 */
/**
 * `open`: a stream (re)opened, so events may have been missed since the last one. `hello`: a tab asks whether a stream
 * is open; `live`: the holder answers that it is.
 */
type Message = { kind: "event"; event: SlateEvent } | { kind: "open" } | { kind: "hello" } | { kind: "live" };

const listeners = new Set<(m: Message) => void>();
let started = false;

function deliver(m: Message): void {
  if (m.kind === "open") serverBack();
  for (const listener of listeners) listener(m);
}

/** Whether this tab holds a stream that is open now. */
let live = false;

function openStream(announce: (m: Message) => void): EventSource {
  const source = new EventSource("/api/events");
  source.onopen = () => {
    live = true;
    announce({ kind: "open" });
  };
  source.onerror = () => {
    live = false;
  };
  const onEvent = (msg: MessageEvent<string>) => announce({ kind: "event", event: JSON.parse(msg.data) as SlateEvent });
  for (const type of TYPES) source.addEventListener(type, onEvent);
  return source;
}

function start(): void {
  if (started) return;
  started = true;
  if (typeof BroadcastChannel === "undefined" || !navigator.locks) {
    openStream(deliver);
    return;
  }
  const channel = new BroadcastChannel("slate:events");
  channel.onmessage = (e: MessageEvent<Message>) => {
    if (e.data.kind === "hello") {
      if (live) channel.postMessage({ kind: "live" } satisfies Message);
    } else deliver(e.data);
  };
  channel.postMessage({ kind: "hello" } satisfies Message);
  // Waits for the lock while another tab holds the stream; holds it, and the stream, until this tab closes.
  void navigator.locks.request("slate:events", () => {
    openStream((m) => {
      deliver(m);
      channel.postMessage(m);
    });
    return new Promise<never>(() => {});
  });
}

/**
 * Keeps the page's data current with what happens elsewhere (an agent, another tab, git): each event invalidates what
 * it touches. A stream that opens after the first (a dropped connection, or another tab taking the stream over)
 * refetches everything, since events in between were missed. `enabled` false while there is nothing to show yet.
 */
export function useLiveEvents(enabled: boolean): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    start();
    const invalidate = batcher(qc);
    /** Whether a stream was already following for this tab: an `open` after that is a reopening, and a gap. */
    let following = false;
    const listener = (m: Message) => {
      if (m.kind === "event") return invalidate(keysFor(m.event));
      if (m.kind === "live") following = true;
      if (m.kind !== "open") return;
      if (following) void qc.invalidateQueries();
      following = true;
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [qc, enabled]);
}
