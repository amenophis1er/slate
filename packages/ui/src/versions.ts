import type { UpdateInfo } from "./api";

/** How long an update may keep the server away before the page says that something may be wrong. */
export const LATE_MS = 3 * 60_000;

/** The one thing the page has to say about versions, the most pressing first. */
export type UpdateNews =
  /** The server is another version than the page. */
  | { kind: "stale"; version: string }
  | { kind: "updating"; version: string; late: boolean }
  | { kind: "failed"; version: string; running: string; error: string; id: string }
  | { kind: "available"; version: string }
  | null;

export function newsOf(info: UpdateInfo | undefined, page: string | null, dismissed: string | null, now: number): UpdateNews {
  if (!info) return null;
  if (page !== null && info.version !== page) return { kind: "stale", version: info.version };
  const { run, latestVersion: latest } = info;
  if (run?.state === "running") return { kind: "updating", version: run.to, late: now - Date.parse(run.startedAt) > LATE_MS };
  if (!info.updateAvailable || !latest) return null;
  if (run?.state === "failed" && run.to === latest && dismissed !== run.id) return { kind: "failed", version: run.to, running: info.version, error: run.error ?? "", id: run.id };
  // Dismissed after it failed, it is dismissed as a version too.
  if (dismissed === latest || (run?.state === "failed" && run.to === latest && dismissed === run.id)) return null;
  return { kind: "available", version: latest };
}
