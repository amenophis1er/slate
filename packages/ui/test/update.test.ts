import { describe, expect, it } from "vitest";
import type { UpdateInfo } from "../src/api";
import { LATE_MS, newsOf } from "../src/versions";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const info = (over: Partial<UpdateInfo> = {}): UpdateInfo => ({ version: "1.0.0", installed: over.version ?? "1.0.0", latestVersion: "1.1.0", updateAvailable: true, run: null, ...over });
const run = (over: Partial<NonNullable<UpdateInfo["run"]>> = {}) => ({ id: "r1", from: "1.0.0", to: "1.1.0", state: "running" as const, startedAt: new Date(NOW).toISOString(), finishedAt: null, error: null, ...over });

describe("what the page says about versions", () => {
  it("tells of a newer one until it is dismissed, and again of the one after", () => {
    expect(newsOf(undefined, "1.0.0", null, NOW)).toBeNull();
    expect(newsOf(info(), "1.0.0", null, NOW)).toEqual({ kind: "available", version: "1.1.0" });
    expect(newsOf(info(), "1.0.0", "1.1.0", NOW)).toBeNull();
    expect(newsOf(info({ latestVersion: "1.2.0" }), "1.0.0", "1.1.0", NOW)).toEqual({ kind: "available", version: "1.2.0" });
    expect(newsOf(info({ latestVersion: null, updateAvailable: false }), "1.0.0", null, NOW)).toBeNull();
  });

  it("tells a page of another version than the server first, dismissed or not", () => {
    expect(newsOf(info({ version: "1.1.0", updateAvailable: false, run: run({ state: "done" }) }), "1.0.0", "1.1.0", NOW)).toEqual({ kind: "stale", version: "1.1.0" });
    // Back to the one before: the same.
    expect(newsOf(info({ version: "0.9.0" }), "1.0.0", null, NOW)).toEqual({ kind: "stale", version: "0.9.0" });
    // Installed by hand under a server that still runs: to reload would not help, whichever the page is.
    for (const page of ["1.0.0", "1.1.0"]) expect(newsOf(info({ installed: "1.1.0" }), page, null, NOW)).toEqual({ kind: "behind", version: "1.1.0" });
    // In development the page is always the newest.
    expect(newsOf(info({ updateAvailable: false }), null, null, NOW)).toBeNull();
  });

  it("tells how an update goes, and when the server stays away", () => {
    expect(newsOf(info({ run: run() }), "1.0.0", "1.1.0", NOW)).toEqual({ kind: "updating", version: "1.1.0", late: false });
    expect(newsOf(info({ run: run() }), "1.0.0", null, NOW + LATE_MS + 1)).toMatchObject({ late: true });
    // From a tab that is behind already; and once the server that answers is the next one, that tab is to be reloaded.
    expect(newsOf(info({ run: run() }), "0.9.0", null, NOW)).toMatchObject({ kind: "updating", version: "1.1.0" });
    expect(newsOf(info({ version: "1.1.0", updateAvailable: false, run: run() }), "1.0.0", null, NOW)).toMatchObject({ kind: "stale" });
  });

  it("tells that one failed and what runs, until dismissed or no longer true", () => {
    const failed = run({ state: "failed", error: "EACCES" });
    expect(newsOf(info({ run: failed }), "1.0.0", null, NOW)).toEqual({ kind: "failed", version: "1.1.0", running: "1.0.0", error: "EACCES", id: "r1" });
    expect(newsOf(info({ run: failed }), "1.0.0", "r1", NOW)).toBeNull();
    expect(newsOf(info({ run: failed, latestVersion: "1.2.0" }), "1.0.0", "r1", NOW)).toEqual({ kind: "available", version: "1.2.0" });
    expect(newsOf(info({ run: failed, latestVersion: "1.2.0" }), "1.0.0", null, NOW)).toEqual({ kind: "available", version: "1.2.0" });
    expect(newsOf(info({ run: failed, version: "1.1.0", updateAvailable: false }), "1.1.0", null, NOW)).toBeNull();
  });
});
