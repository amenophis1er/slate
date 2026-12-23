// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, type Artifact, type ArtifactRevision, type DesignOp, type SheetOp } from "../src/api";
import { framesChosen, opsMade, readDesign, sameFrames, withFrames } from "../src/design";
import { Unreachable } from "../src/inOrder";
import { type SheetEdit, useSaves } from "../src/saves";
import { readSheet, withOps } from "../src/sheet";

// Outside a page: the saves of an artifact, without its drawing.
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), useEffect: () => {}, useSyncExternalStore: () => {} }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const row = (name: string): SheetOp => ({ op: "insert", at: 1, rows: [[name]] });
let ids = 0;

/** An artifact on a server that can lose an answer, or be away; and the page's saves of its rows. */
function sheet() {
  const id = `sheet-${++ids}`;
  const kept: Artifact[] = [];
  const write = (rows: string[], author: "user" | "agent") => {
    kept.push({ id, kind: "sheet", title: "Sheet", content: JSON.stringify({ columns: [{ name: "Name", type: "text" }], rows: rows.map((r) => [r]) }), revision: kept.length + 1, author } as Artifact);
    return kept.at(-1)!;
  };
  const rowsOf = (a: Artifact) => readSheet(a.content).rows.map((r) => r[0] as string);
  const rows = () => rowsOf(kept.at(-1)!);
  write(["a"], "agent");
  const at = { fate: "answers" as "answers" | "away" | "loses its answer" | "answers only refusals", history: 50, merged: [] as number[] };
  const inHistory = () => kept.filter((a) => !at.merged.includes(a.revision)).slice(-at.history);
  vi.spyOn(api, "artifact").mockImplementation(async (_, revision) => {
    const found = revision ? inHistory().find((a) => a.revision === revision) : kept.at(-1);
    if (!found) throw new ApiError(404, "not_found", "no such revision");
    return found;
  });
  vi.spyOn(api, "artifactRevisions").mockImplementation(async () => inHistory().reverse().map((a) => ({ ...a, note: null }) as unknown as ArtifactRevision));
  const saves = useSaves(id);
  const send = async (expected: number | undefined, make: (now: Artifact) => string[]) => {
    if (at.fate === "away") throw new Unreachable("Failed to fetch");
    const now = kept.at(-1)!;
    if (expected !== undefined && expected !== now.revision) throw new ApiError(409, "conflict", "rewritten", { artifact: now });
    if (at.fate === "answers only refusals") throw new Unreachable("Failed to fetch");
    const written = write(make(now), "user");
    if (at.fate === "loses its answer") throw new Unreachable("Failed to fetch");
    return written;
  };
  const insert = (...ops: SheetOp[]) => {
    const n = saves.begin(kept.at(-1));
    return saves.queue.ops(ops, (all: SheetOp[]) =>
      saves.write({
        n,
        ops: all,
        send: (expected, left) => send(expected, (now) => withOps(readSheet(now.content), left).rows.map((r) => r[0] as string)),
        made: (now, before, sent) => JSON.stringify(readSheet(now.content)) === JSON.stringify(withOps(readSheet(before.content), sent)),
        clash: () => "refused",
      }),
    );
  };
  return { at, kept, rows, rowsOf, saves, write, send, insert };
}

describe("ArtifactSaves.write", () => {
  it("does not make a write twice whose answer was lost, and makes the next to it", async () => {
    vi.useFakeTimers();
    const s = sheet();
    s.at.fate = "loses its answer";
    const saves = [s.insert(row("b")), s.insert(row("c"))];
    await vi.advanceTimersByTimeAsync(0);
    s.at.fate = "answers";
    await vi.advanceTimersByTimeAsync(1000);
    expect((await Promise.all(saves)).map((a) => a?.revision)).toEqual([2, 3]);
    expect(s.rows()).toEqual(["c", "b", "a"]);
    expect(s.saves.shown.away).toBe(false);
  });

  it("sends only the ops not made yet, when a lost write goes again together with those behind it", async () => {
    vi.useFakeTimers();
    const s = sheet();
    s.at.fate = "loses its answer";
    const saves = [s.insert(row("b")), s.insert(row("c"))];
    await vi.advanceTimersByTimeAsync(0);
    s.at.fate = "answers";
    window.dispatchEvent(new Event("pagehide"));
    await Promise.all(saves);
    expect(s.rows()).toEqual(["c", "b", "a"]);
    await vi.advanceTimersByTimeAsync(1000);
  });

  it("goes on from the op that was made, when what goes after it does not reach the server either", async () => {
    vi.useFakeTimers();
    const s = sheet();
    s.at.fate = "loses its answer";
    const saves = [s.insert(row("b")), s.insert(row("c"))];
    await vi.advanceTimersByTimeAsync(0);
    s.at.fate = "answers only refusals";
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    s.at.fate = "answers";
    await vi.advanceTimersByTimeAsync(20_000);
    await Promise.all(saves);
    expect(s.rows()).toEqual(["c", "b", "a"]);
  });

  it("saves the whole of a text over what someone else wrote while the server was away, once, and tells of it", async () => {
    vi.useFakeTimers();
    for (const lost of [false, true]) {
      const s = sheet();
      s.at.fate = "away";
      const n = s.saves.begin(s.kept.at(-1));
      const write = {
        n,
        made: (now: Artifact) => s.rowsOf(now)[0] === "mine",
        send: async (expected: number | undefined) => s.send(expected, () => ["mine"]),
      };
      const saved = s.saves.queue.whole(() => s.saves.write(write));
      await vi.advanceTimersByTimeAsync(0);
      s.write(["agent"], "agent");
      if (lost) {
        s.at.fate = "loses its answer";
        await vi.advanceTimersByTimeAsync(1000);
      }
      s.at.fate = "answers";
      await vi.advanceTimersByTimeAsync(5000);
      expect((await saved)?.revision).toBe(3);
      expect(s.saves.made).toBe(3);
      expect(s.kept.map((a) => a.author)).toEqual(["agent", "agent", "user"]);
      expect(s.saves.shown.over).toEqual({ revision: 2, author: "agent", away: true });
    }
  });

  it("does not write over a revision made while the server was away, nor behind its back after one that was saved", async () => {
    vi.useFakeTimers();
    for (const fate of ["away", "loses its answer"] as const) {
      const s = sheet();
      s.at.fate = fate;
      const [one, two] = [s.insert(row("b")), s.insert(row("c"))].map((save) => save!.then((a) => a?.revision, (err: Error) => err.message));
      await vi.advanceTimersByTimeAsync(0);
      s.write(["agent"], "agent");
      s.at.fate = "answers";
      await vi.advanceTimersByTimeAsync(1000);
      expect(await one).toBe(fate === "away" ? "rewritten" : 2);
      expect(await two).toBe("rewritten");
      expect(s.rows()).toEqual(["agent"]);
    }
  });

  it("does not send again what adds something once the history cannot tell whether it was made, and says so", async () => {
    vi.useFakeTimers();
    // The first history reaches back to what the write was made to, without the steps of a run; the others do not.
    for (const [history, adds, made] of [[50, true, true], [2, true, false], [2, false, true]] as const) {
      const s = sheet();
      s.at.history = history;
      s.at.fate = "away";
      const add = (name: string) => {
        const n = s.saves.begin(s.kept.at(-1));
        return s.saves.queue
          .ops([name], (all: string[]) => s.saves.write({ n, ops: all, send: (expected, left) => s.send(expected, (now) => [...s.rowsOf(now), ...left]), made: () => false, adds: () => adds }))
          .then((a) => a?.revision, (err: Error) => err.message);
      };
      const [one, two] = [add("one"), add("two")];
      await vi.advanceTimersByTimeAsync(0);
      for (const text of ["x", "y", "z"]) s.write([text], "user");
      s.at.merged = [2, 3];
      if (history === 2) s.write(["z"], "user");
      const last = s.kept.length;
      s.at.fate = "answers";
      await vi.advanceTimersByTimeAsync(1000);
      if (made) expect(await one).toBe(last + 1);
      else expect(await one).toMatch(/not certain/);
      expect(await two).toBe(made ? last + 2 : last + 1);
      expect(s.rows()).toEqual(made ? ["z", "one", "two"] : ["z", "two"]);
    }
  });
});

describe("a board's own ops", () => {
  const board = (...frames: [id: string, content: string, parent?: string][]) =>
    readDesign(JSON.stringify({ frames: frames.map(([id, content, parent]) => ({ id, name: id, kind: "svg", content, parent: parent ?? null, iterations: [{ content: "old" }] })) }));
  const edit = (content: string): DesignOp => ({ op: "update_frame", frame: "a", content });
  const branch: DesignOp = { op: "duplicate_frame", frame: "a" };

  it("tells whether they were made", () => {
    const base = board(["a", "1"]);
    expect(opsMade(board(["a", "3"], ["b", "x"]), base, [edit("2"), edit("3")])).toBe(true);
    expect(opsMade(board(["a", "2"]), base, [edit("2"), edit("3")])).toBe(false);
    expect(opsMade(board(["a", "old"]), base, [{ op: "restore_iteration", frame: "a", iteration: 1 }])).toBe(true);
    expect(opsMade(base, base, [branch])).toBe(false);
    expect(opsMade(board(["a", "1"], ["a2", "1", "a"]), base, [branch])).toBe(true);
    expect(opsMade(board(["a", "1"], ["a2", "1", "a"]), base, [branch, branch])).toBe(false);
  });

  it("tells whether a frame was chosen, and does not say so of what it cannot tell", () => {
    const base = board(["a", "1"], ["v", "1", "a"], ["b", "1"]);
    const chosen = (...ids: string[]) => ({ ...base, frames: base.frames.map((f) => ({ ...f, chosen: ids.includes(f.id) })) });
    const choose = (frame: string, chosen?: boolean): DesignOp => ({ op: "choose_frame", frame, chosen });
    expect(opsMade(base, base, [choose("a")])).toBe(false);
    expect(opsMade(chosen("a"), base, [choose("a")])).toBe(true);
    // One of a family at a time.
    expect(opsMade(chosen("a", "v"), base, [choose("a"), choose("v")])).toBe(false);
    expect(opsMade(chosen("v", "b"), chosen("b"), [choose("a"), choose("v")])).toBe(true);
    expect(opsMade(base, chosen("a"), [choose("a", false)])).toBe(true);
    expect(opsMade(base, base, [{ op: "update_frame", frame: "a", name: "Other" }])).toBe(false);
    expect(withFrames(chosen("a"), {}, framesChosen(chosen("a"), [choose("v")])).frames.map((f) => f.chosen)).toEqual([false, true, false]);
  });

  it("tells whether the frames they name are as they were", () => {
    const base = board(["a", "1"], ["b", "1"]);
    expect(sameFrames(board(["a", "1"], ["b", "2"], ["c", "1"]), base, [edit("2")])).toBe(true);
    expect(sameFrames(board(["a", "9"], ["b", "1"]), base, [edit("2")])).toBe(false);
    expect(sameFrames(board(["b", "1"]), base, [branch])).toBe(false);
  });
});

describe("edits of a sheet", () => {
  it("go with those they were made after, until the sheet on show is the server's again", async () => {
    const sheetOf = (rows: string[], revision: number) => ({ id: "s", kind: "sheet", revision, author: "user", content: JSON.stringify({ columns: [{ name: "Name", type: "text" }], rows: rows.map((r) => [r]) }) }) as Artifact;
    const view = { rows: { of: 3, to: 4, runs: [[0, 1, 3]] } } as Artifact["view"];
    const answers = [sheetOf(["b", "a"], 2), { ...sheetOf(["agent", "c", "b", "a"], 4), view }, sheetOf(["agent", "d", "c", "b", "a"], 5)];
    const sent: unknown[] = [];
    vi.spyOn(api, "updateArtifact").mockImplementation(async (_, patch) => {
      sent.push([patch.madeTo, patch.ops?.map((op) => (op.op === "insert" ? op.rows[0]![0] : "?")), new Set(patch.opIds).size, patch.view]);
      return answers.shift()!;
    });
    const saves = useSaves("sheet-edits");
    const insert = (name: string) => {
      saves.beginSheet(sheetOf(["a"], 1));
      saves.sheetRun.unanswered++;
      return saves.queue.ops(saves.sheetEdits([row(name)]), (all: SheetEdit[], signal) => saves.writeSheet(all, signal, saves.asked)).finally(() => {
        saves.sheetRun.unanswered--;
        saves.endSheet();
      });
    };
    await Promise.all(["b", "c", "d"].map(insert));
    expect(sent).toEqual([[1, ["b"], 1, undefined], [2, ["c"], 1, undefined], [4, ["d"], 1, view]]);
    expect(saves.sheetRun).toMatchObject({ unanswered: 0, base: null, edits: [] });
  });

  it("go in requests of as many as one takes, and on from the last answered when they are sent again", async () => {
    const sent: [number | undefined, number, string][] = [];
    let revision = 1;
    vi.spyOn(api, "updateArtifact").mockImplementation(async (_, patch) => {
      sent.push([patch.madeTo, patch.ops!.length, patch.opIds![0]!]);
      if (sent.length === 2) throw new Unreachable("away");
      return { id: "s", kind: "sheet", revision: (revision += 2), content: "{}", view: { rows: { of: 1, to: 2, runs: [[0, 1, 1]] } } } as unknown as Artifact;
    });
    const saves = useSaves("sheet-many");
    saves.beginSheet({ id: "s", kind: "sheet", revision: 1, content: "{}" } as Artifact);
    const edits = saves.sheetEdits(Array.from({ length: 4500 }, () => ({ op: "set", row: 1, column: 1, value: "x" })));
    const write = () => saves.writeSheet(edits, new AbortController().signal, 1);
    await expect(write()).rejects.toThrow("away");
    await write();
    expect(sent.map(([madeTo, n, id]) => [madeTo, n, id === edits[2000]!.id])).toEqual([[1, 2000, false], [3, 2000, true], [3, 2000, true], [5, 500, false]]);
    expect(saves.sheetRun).toMatchObject({ edits: [], base: { revision: 7 } });
  });
});

describe("whose a revision is", () => {
  const at = (revision: number, content: string, author: "user" | "agent" = "user", title = "Page") => ({ id: "w", kind: "html", title, content, revision, author }) as Artifact;
  const send = (saves: ReturnType<typeof useSaves>, content: string, answer: Promise<Artifact>, ops?: unknown[]) => {
    const n = saves.begin(at(1, "a"));
    return saves.queue.whole(() => saves.write({ n, send: () => answer, made: (now) => now.content === content, ...(ops ? { ops } : {}) }));
  };
  const never = new Promise<never>(() => {});

  it("is the page's own when it answers a save, or holds what one on its way makes", async () => {
    const saves = useSaves("whose-1");
    const first = send(saves, "b", Promise.resolve(at(2, "b")));
    void send(saves, "c", never);
    await first;
    await Promise.resolve();
    expect(saves.ours(at(2, "b"))).toBe(true);
    expect([saves.ours(at(3, "c")), saves.unanswered(at(3, "c"))]).toEqual([true, true]);
    expect(saves.unanswered(at(2, "b"))).toBe(false);
    expect(saves.ours(at(3, "c", "agent"))).toBe(false);
    expect(saves.ours(at(3, "of another tab"))).toBe(false);
    // Renamed by someone else before it.
    expect(saves.ours(at(4, "c", "user", "Renamed"))).toBe(false);
    // Of the saves asked for until some moment, only.
    expect([saves.ours(at(2, "b"), (n) => n <= 1), saves.ours(at(3, "c"), (n) => n <= 1), saves.ours(at(3, "c"), (n) => n <= 2)]).toEqual([true, false, true]);
  });

  it("is not when changes were made to what someone else had written", async () => {
    const saves = useSaves("whose-2");
    const first = send(saves, "b", Promise.resolve(at(3, "b, and an agent's")), [1]);
    void send(saves, "c", never, [2]);
    await first;
    await Promise.resolve();
    expect(saves.ours(at(3, "b, and an agent's"))).toBe(false);
    expect(saves.ours(at(4, "c"))).toBe(false);
  });
});
