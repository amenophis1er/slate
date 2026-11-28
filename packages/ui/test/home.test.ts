import { describe, expect, it } from "vitest";
import type { OverviewProject, OverviewWorkspace } from "../src/api";
import { byRecent, needsYou, needsYouLine, since, summarize, summaryLine } from "../src/home";

const project = (name: string, counts: Partial<OverviewProject["counts"]>, extra: Partial<OverviewProject> = {}): OverviewProject =>
  ({ id: name, name, archived: false, blocked: 0, next: null, lastActivity: "2026-01-01T00:00:00.000Z", counts: { backlog: 0, active: 0, review: 0, done: 0, ...counts }, ...extra }) as OverviewProject;

const workspace = (projects: OverviewProject[]): OverviewWorkspace => ({ id: "w", name: "work", rootPath: "/w", projects }) as OverviewWorkspace;

describe("home summary", () => {
  it("rolls up visible projects and counts archived ones separately", () => {
    const s = summarize(
      workspace([
        project("a", { backlog: 3, active: 2, review: 1, done: 6 }, { blocked: 2 }),
        project("b", { active: 5 }, { blocked: 1 }),
        project("old", { active: 9 }, { archived: true, blocked: 4 }),
      ]),
    );
    expect(s.lines.map((l) => [l.project.name, l.inMotion, l.toTest, l.blocked, l.done, l.total])).toEqual([
      ["a", 2, 1, 2, 6, 12],
      ["b", 5, 0, 1, 0, 5],
    ]);
    expect(s.empty).toEqual([]);
    expect(s.archived).toBe(1);
    expect(summaryLine(s)).toBe("2 projects · 7 in motion · 3 blocked");
  });

  it("says project in the singular and handles empty workspaces", () => {
    expect(summaryLine(summarize(workspace([project("a", {})])))).toBe("1 project · 0 in motion · 0 blocked");
    expect(summarize(workspace([]))).toMatchObject({ lines: [], empty: [], archived: 0, inMotion: 0, blocked: 0 });
  });

  it("folds projects with no items and puts the busiest first", () => {
    const s = summarize(workspace([project("quiet", { done: 4 }), project("none", {}), project("busy", { review: 1 })]));
    expect(s.lines.map((l) => l.project.name)).toEqual(["busy", "quiet"]);
    expect(s.empty.map((l) => l.project.name)).toEqual(["none"]);
    expect(summaryLine(s)).toBe("3 projects · 0 in motion · 0 blocked");
  });

  it("lists what needs you across workspaces, most waiting first", () => {
    const overview = {
      workspaces: [
        workspace([project("a", { review: 1 }), project("calm", { active: 3 })]),
        { ...workspace([project("b", { review: 4 }, { blocked: 2 })]), id: "w2" },
      ],
    };
    const lines = needsYou(overview);
    expect(lines.map((l) => l.project.name)).toEqual(["b", "a"]);
    expect(needsYouLine(lines)).toBe("5 items ready for you to check and 2 blocked, in 2 projects.");
    expect(needsYouLine([])).toBe("Nothing is waiting for you to check, and nothing is blocked.");
    expect(needsYouLine(needsYou({ workspaces: [workspace([project("x", { backlog: 1 }, { blocked: 1 })])] }))).toBe("1 item blocked, in 1 project.");
  });

  it("orders cards by the latest change", () => {
    const s = summarize(
      workspace([
        project("old", { done: 1 }, { lastActivity: "2026-01-01T00:00:00.000Z" }),
        project("new", { done: 1 }, { lastActivity: "2026-03-01T00:00:00.000Z" }),
      ]),
    );
    expect([...s.lines].sort(byRecent).map((l) => l.project.name)).toEqual(["new", "old"]);
  });

  it("says how long ago in words", () => {
    const now = Date.parse("2026-11-28T12:00:00Z");
    const ago = (ms: number) => since(new Date(now - ms).toISOString(), now);
    expect(ago(20_000)).toBe("just now");
    expect(ago(5 * 60_000)).toBe("5 min ago");
    expect(ago(3 * 3_600_000)).toBe("3 h ago");
    expect(ago(30 * 3_600_000)).toBe("yesterday");
    expect(ago(4 * 86_400_000)).toBe("4 days ago");
    expect(ago(21 * 86_400_000)).toBe("3 weeks ago");
  });
});
