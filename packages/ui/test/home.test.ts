import { describe, expect, it } from "vitest";
import type { Overview, OverviewProject, OverviewWorkspace } from "../src/api";
import { byRecent, directory, directoryLine, findsProject, inTab, nextLine, order, questionsWaiting, since, waitingLine } from "../src/home";

const project = (name: string, counts: Partial<OverviewProject["counts"]>, extra: Partial<OverviewProject> = {}): OverviewProject =>
  ({ id: name, name, archived: false, blocked: 0, waitingQuestions: 0, next: null, lastActivity: "2026-01-01T00:00:00.000Z", counts: { backlog: 0, active: 0, review: 0, done: 0, ...counts }, ...extra }) as OverviewProject;

const workspace = (projects: OverviewProject[]): OverviewWorkspace => ({ id: "w", name: "work", rootPath: "/w", projects }) as OverviewWorkspace;

describe("home directory", () => {
  it("lists visible projects with their counts and counts archived ones separately", () => {
    const d = directory([
      workspace([
        project("a", { backlog: 3, active: 2, review: 1, done: 6 }, { blocked: 2 }),
        project("b", { active: 5 }, { blocked: 1 }),
        project("old", { active: 9 }, { archived: true, blocked: 4 }),
      ]),
    ]);
    expect(d.lines.map((l) => [l.project.name, l.inMotion, l.toTest, l.blocked, l.done, l.total])).toEqual([
      ["a", 2, 1, 2, 6, 12],
      ["b", 5, 0, 1, 0, 5],
    ]);
    expect(d.archived).toBe(1);
    expect(directoryLine(d)).toBe("2 projects · 1 item to check · 3 blocked");
  });

  it("narrows to one workspace, says across only for several, and finds bare workspaces", () => {
    const all = [workspace([project("a", { review: 2 })]), { ...workspace([project("b", {})]), id: "w2", name: "other" }, { ...workspace([]), id: "w3", name: "bare" }];
    expect(directoryLine(directory(all))).toBe("2 projects across 3 workspaces · 2 items to check · 0 blocked");
    expect(directory(all, "w2").lines.map((l) => l.project.name)).toEqual(["b"]);
    expect(directory(all, "gone").workspaces).toHaveLength(3);
    expect(directory(all).bare.map((w) => w.name)).toEqual(["bare"]);
  });

  it("sorts the tabs' projects by what waits on you, and finds them by name, key or workspace", () => {
    const d = directory([workspace([project("calm", { active: 3 }), project("a", { review: 1 }), project("b", { review: 4 }, { blocked: 2 }), project("asks", { backlog: 1 }, { waitingQuestions: 2 }), project("over", { done: 2 }, { key: "OVR" })])]);
    expect(d.lines.filter(inTab["Needs you"]).sort(order["Most waiting"]).map((l) => l.project.name)).toEqual(["b", "asks", "a"]);
    expect(d.lines.filter(inTab["In motion"]).map((l) => l.project.name)).toEqual(["calm"]);
    expect(d.lines.filter(inTab.Completed).map((l) => l.project.name)).toEqual(["over"]);
    expect(d.lines.filter((l) => findsProject(l, "ovr")).map((l) => l.project.name)).toEqual(["over"]);
    expect(d.lines.filter((l) => findsProject(l, "work calm")).map((l) => l.project.name)).toEqual(["calm"]);
  });

  it("says what is next, or why nothing is", () => {
    const [next, none, done, waiting] = directory([
      workspace([project("n", { backlog: 1 }, { next: { id: "x", title: "Ship it" } }), project("e", {}), project("d", { done: 2 }), project("w", { backlog: 1 }, { blocked: 1 })]),
    ]).lines.map(nextLine);
    expect([next, none, done, waiting]).toEqual(["Ship it", "No items yet", "All items complete", "Waiting on dependencies"]);
  });

  it("orders cards by the latest change", () => {
    const d = directory([
      workspace([
        project("old", { done: 1 }, { lastActivity: "2026-01-01T00:00:00.000Z" }),
        project("new", { done: 1 }, { lastActivity: "2026-03-01T00:00:00.000Z" }),
      ]),
    ]);
    expect([...d.lines].sort(byRecent).map((l) => l.project.name)).toEqual(["new", "old"]);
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

describe("questions waiting", () => {
  it("counts those of every workspace, without archived projects", () => {
    const asks = (n: number, extra: Partial<OverviewProject> = {}) => project("p", {}, { waitingQuestions: n, ...extra });
    expect(questionsWaiting({ workspaces: [workspace([asks(2), asks(5, { archived: true })]), workspace([asks(1)])] } as Overview)).toBe(3);
    expect(questionsWaiting(undefined)).toBe(0);
    expect([0, 1, 2].map(waitingLine)).toEqual(["", "1 question waiting for you", "2 questions waiting for you"]);
  });
});
