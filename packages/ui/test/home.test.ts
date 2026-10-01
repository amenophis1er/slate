import { describe, expect, it } from "vitest";
import type { OverviewProject, OverviewWorkspace } from "../src/api";
import { summarize, summaryLine } from "../src/home";

const project = (name: string, counts: Partial<OverviewProject["counts"]>, extra: Partial<OverviewProject> = {}): OverviewProject =>
  ({ id: name, name, archived: false, blocked: 0, next: null, counts: { backlog: 0, active: 0, review: 0, done: 0, ...counts }, ...extra }) as OverviewProject;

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
    expect(s.archived).toBe(1);
    expect(summaryLine(s)).toBe("2 projects · 7 in motion · 3 blocked");
  });

  it("says project in the singular and handles empty workspaces", () => {
    expect(summaryLine(summarize(workspace([project("a", {})])))).toBe("1 project · 0 in motion · 0 blocked");
    expect(summarize(workspace([]))).toMatchObject({ lines: [], archived: 0, inMotion: 0, blocked: 0 });
  });
});
