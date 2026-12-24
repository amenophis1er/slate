import type { UpdateInfo } from "./api";

/** How long an update may keep the server away before the page says that something may be wrong. */
export const LATE_MS = 3 * 60_000;

/** The one thing the page has to say about versions, the most pressing first. */
export type UpdateNews =
  /** The server is newer than the page. */
  | { kind: "stale"; version: string }
  /** The page is newer than the server: another version was installed, and the one before still runs. */
  | { kind: "behind"; version: string }
  | { kind: "updating"; version: string; late: boolean }
  | { kind: "failed"; version: string; running: string; error: string; id: string }
  | { kind: "available"; version: string }
  | null;

/** Which of two versions is newer: above 0 when it is `a`. */
function compare(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split(/[-+]/)[0]!.split(".").map(Number)) as [number[], number[]];
  const at = x.findIndex((n, i) => n !== y[i]);
  return at < 0 ? 0 : x[at]! - (y[at] ?? 0);
}

export function newsOf(info: UpdateInfo | undefined, page: string | null, dismissed: string | null, now: number): UpdateNews {
  if (!info) return null;
  const ahead = page === null ? 0 : compare(info.version, page);
  if (ahead > 0) return { kind: "stale", version: info.version };
  const { run, latestVersion: latest } = info;
  if (run?.state === "running") return { kind: "updating", version: run.to, late: now - Date.parse(run.startedAt) > LATE_MS };
  if (page !== null && ahead < 0) return { kind: "behind", version: page };
  if (!info.updateAvailable || !latest) return null;
  if (run?.state === "failed" && run.to === latest && dismissed !== run.id) return { kind: "failed", version: run.to, running: info.version, error: run.error ?? "", id: run.id };
  // Dismissed after it failed, it is dismissed as a version too.
  if (dismissed === latest || (run?.state === "failed" && run.to === latest && dismissed === run.id)) return null;
  return { kind: "available", version: latest };
}
