import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 60 * 60 * 1000;
export const REGISTRY_URL = "https://registry.npmjs.org/slateboard/latest";

/** Resolves the latest published version, or null when the package is not published. Throws on network errors. */
export type LatestVersionFetcher = () => Promise<string | null>;

export interface UpdateCache {
  checkedAt: string;
  latestVersion: string | null;
}

export interface UpdateStatus {
  latestVersion: string | null;
  updateAvailable: boolean;
}

export function updateCachePath(home: string): string {
  return path.join(home, "update-check.json");
}

export function readUpdateCache(home: string): UpdateCache | null {
  try {
    const parsed = JSON.parse(readFileSync(updateCachePath(home), "utf8")) as Partial<UpdateCache>;
    if (typeof parsed.checkedAt !== "string") return null;
    return { checkedAt: parsed.checkedAt, latestVersion: typeof parsed.latestVersion === "string" ? parsed.latestVersion : null };
  } catch {
    return null;
  }
}

export function writeUpdateCache(home: string, cache: UpdateCache): void {
  writeFileSync(updateCachePath(home), JSON.stringify(cache), { mode: 0o600 });
}

/** Whether the user turned the check off: SLATE_NO_UPDATE_CHECK, or `"updateCheck": false` in $SLATE_HOME/config.json, which a login service sees too. */
export function updateCheckOff(home: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.SLATE_NO_UPDATE_CHECK) return true;
  try {
    return (JSON.parse(readFileSync(path.join(home, "config.json"), "utf8")) as { updateCheck?: unknown } | null)?.updateCheck === false;
  } catch {
    return false;
  }
}

function parts(v: string): number[] {
  return v.replace(/^v/, "").split(/[-+]/)[0]!.split(".").map((n) => Number(n) || 0);
}

/** Compares dotted numeric versions; prerelease and build suffixes are ignored. */
export function compareVersions(a: string, b: string): number {
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

export function updateStatus(current: string, latest: string | null): UpdateStatus {
  return { latestVersion: latest, updateAvailable: latest !== null && compareVersions(latest, current) > 0 };
}

export const registryFetcher: LatestVersionFetcher = async () => {
  const res = await fetch(REGISTRY_URL, { signal: AbortSignal.timeout(5000), headers: { accept: "application/json" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`registry answered ${res.status}`);
  const body = (await res.json()) as { version?: unknown };
  return typeof body.version === "string" ? body.version : null;
};

export interface UpdateChecker {
  /** The cached status; starts a background refresh when the cache is older than a day. Never throws or blocks. */
  status(): UpdateStatus;
  /** Settles when the in-flight refresh (if any) is done. For tests and shutdown. */
  settled(): Promise<void>;
}

export function createUpdateChecker(options: {
  home: string;
  version: string;
  fetchLatest: LatestVersionFetcher | null;
  now?: () => number;
  /** Whether the user turned it off: asked each time, so that it is off, or on, at once. */
  off?: () => boolean;
}): UpdateChecker {
  const now = options.now ?? Date.now;
  let cache = readUpdateCache(options.home);
  let inflight: Promise<void> | null = null;
  let failedAt = -Infinity;

  const stale = () => !cache || now() - Date.parse(cache.checkedAt) >= UPDATE_CHECK_INTERVAL_MS || Number.isNaN(Date.parse(cache.checkedAt));

  const refresh = () => {
    const fetchLatest = options.fetchLatest;
    if (!fetchLatest || inflight || !stale() || now() - failedAt < RETRY_AFTER_FAILURE_MS) return;
    inflight = (async () => {
      try {
        const latestVersion = await fetchLatest();
        cache = { checkedAt: new Date(now()).toISOString(), latestVersion };
        writeUpdateCache(options.home, cache);
      } catch {
        // Offline or registry trouble: keep the old cache and try again in an hour.
        failedAt = now();
      } finally {
        inflight = null;
      }
    })();
  };

  return {
    status() {
      // Turned off, what an earlier check found is not told either.
      if (!options.fetchLatest || options.off?.()) return { latestVersion: null, updateAvailable: false };
      refresh();
      return updateStatus(options.version, cache?.latestVersion ?? null);
    },
    settled: () => inflight ?? Promise.resolve(),
  };
}
