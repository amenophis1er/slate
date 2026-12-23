import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GH_TIMEOUT_MS, prFromUrl, readPrs, repoFromRemote } from "../src/gh.js";
import { remoteRepo } from "../src/git.js";
import { MAX_BOARD_PRS, PR_FRESH_MS, PR_KEEP_MS, PR_MISSING_MS } from "../src/services/prs.js";
import { type FakeGhState, fakeGh, withRemotes } from "./fake-gh.js";
import { gitRepo, mkdirs, setup, tempDir } from "./helpers.js";

const GITHUB: FakeGhState = {
  hosts: ["github.com"],
  prs: {
    "github.com/ada/app#1": ["OPEN", false, "SUCCESS"],
    "github.com/ada/app#2": ["OPEN", true, "PENDING"],
    "github.com/ada/app#3": ["MERGED", false, "FAILURE"],
    "github.com/ada/app#4": ["CLOSED"],
    "github.com/ada/other#1": ["OPEN", false, "ERROR"],
  },
};

let gh: ReturnType<typeof fakeGh>;
const closes: (() => void)[] = [];
beforeEach(() => {
  gh = fakeGh(GITHUB);
});
afterEach(() => {
  while (closes.length) closes.pop()!();
  vi.useRealTimers();
  gh.restore();
});

function board(remotes: Record<string, string> = { origin: "git@github.com:Ada/App.git" }) {
  const s = setup();
  closes.push(s.services.prs.close);
  withRemotes(s.project.path, remotes);
  const pr = (title: string, targets: string[], extra = {}) => s.add(title, { refs: targets.map((target) => ({ type: "pr", target })), ...extra });
  const project = () => s.services.prs.forProject(s.project.id);
  /** What the board shows once nothing is on its way. */
  const settled = async () => {
    await vi.waitFor(async () => expect((await project()).pending).toBe(false), WAIT);
    return (await project()).items;
  };
  return { ...s, pr, project, settled };
}

/** `gh` is a process of its own, which takes its time on a busy machine. */
const WAIT = { timeout: 5000, interval: 20 };

/** Moves the clock without waiting, for what depends on age. */
function later(ms: number): void {
  const now = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now + ms);
}

describe("naming a pull request", () => {
  it("reads the repository from every form of remote", () => {
    const repo = { host: "github.com", owner: "ada", name: "app.js" };
    for (const url of ["https://github.com/Ada/app.js.git", "https://user:secret@github.com/ada/app.js", "git@github.com:ada/app.js.git", "ssh://git@github.com:22/ada/app.js", "ssh://git@ssh.github.com:443/ada/app.js.git", "github.com:ada/app.js"]) {
      expect(repoFromRemote(url), url).toEqual(repo);
    }
    for (const url of ["/srv/git/app.git", "../app", "https://github.com/ada", "file:///srv/a/b", "git@-oProxyCommand=x:a/b", "https://github.com/-x/app", "https://git.example/group/sub/app"]) {
      expect(repoFromRemote(url), url).toBeNull();
    }
  });

  it("reads a pull request from its address and from no other", () => {
    expect(prFromUrl("https://github.com/Ada/app/pull/42/files?w=1#diff")).toEqual({ repo: { host: "github.com", owner: "ada", name: "app" }, number: 42 });
    for (const url of ["https://github.com/ada/app/issues/42", "https://github.com/ada/app/pull/0", "https://github.com/ada/app/pull/99999999999", "https://github.com:8443/ada/app/pull/1", "https://me@github.com/ada/app/pull/1", "https://github.com/--x/app/pull/1", "https://github.com/a%22b/app/pull/1", "javascript:alert(1)"]) {
      expect(prFromUrl(url), url).toBeNull();
    }
  });

  it("picks the remote gh would", async () => {
    const dir = tempDir();
    const pick = async (name: string, remotes: Record<string, string>, extra?: string) => {
      withRemotes(path.join(dir, name), remotes, extra);
      return (await remoteRepo(path.join(dir, name)))?.owner;
    };
    const both = { origin: "git@github.com:fork/app", upstream: "https://github.com/main/app" };
    expect(await pick("a", { mirror: "https://github.com/mirror/app", origin: both.origin })).toBe("fork");
    expect(await pick("b", both)).toBe("main");
    expect(await pick("c", both, '[remote "origin"]\n\tgh-resolved = base\n')).toBe("fork");
    expect(await pick("d", both, '[remote "origin"]\n\tgh-resolved = chosen/app\n')).toBe("chosen");
    expect(await pick("e", {})).toBeUndefined();
    expect(await remoteRepo(path.join(dir, "missing"))).toBeNull();
  });
});

describe("pull request status", () => {
  it("shows each state and its checks, read in one query after an answer that did not wait", async () => {
    const { pr, project, settled } = board();
    gh.set({ ...GITHUB, delay: 300 });
    const all = pr("all", ["1", "#2", "3", "https://github.com/ada/app/pull/4"]);
    pr("no pull request", []);
    expect(await project()).toEqual({ items: {}, pending: true });
    expect(await settled()).toEqual({
      [all.id]: [
        { number: 1, state: "open", checks: "passing" },
        { number: 2, state: "draft", checks: "running" },
        { number: 3, state: "merged", checks: "failing" },
        { number: 4, state: "closed", checks: null },
      ],
    });
    expect(gh.queries()).toHaveLength(1);
    expect(gh.checks()).toHaveLength(1);
  });

  it("counts a pull request attached by number and by address once, and reads another repository's by address", async () => {
    const { pr, settled } = board();
    const item = pr("a", ["1", "https://github.com/ADA/app/pull/1/files", "https://github.com/ada/other/pull/1"]);
    expect((await settled())[item.id]).toEqual([
      { number: 1, state: "open", checks: "passing" },
      { number: 1, state: "open", checks: "failing" },
    ]);
    expect(gh.queries()).toHaveLength(2);
  });

  it("does not ask about finished items for a board; opening one does", async () => {
    const { pr, project, settled, services } = board();
    const done = pr("done", ["3"], { status: "done" });
    expect(await project()).toEqual({ items: {}, pending: false });
    expect(gh.lines()).toEqual([]);
    expect(await services.prs.forItem(done.id)).toEqual({ refs: {}, pending: true });
    await vi.waitFor(async () => expect(await services.prs.forItem(done.id)).toEqual({ refs: { [done.refs[0]!.id]: { number: 3, state: "merged", checks: "failing" } }, pending: false }), WAIT);
    expect(await settled()).toEqual({});
  });

  it("leaves out what the user cannot see, keeps the others, and asks for it again only much later", async () => {
    const { pr, project, settled } = board();
    const item = pr("a", ["1", "404"]);
    expect((await settled())[item.id]).toEqual([{ number: 1, state: "open", checks: "passing" }]);
    later(PR_FRESH_MS + 1);
    await project();
    vi.useRealTimers();
    await vi.waitFor(() => expect(gh.queries()).toHaveLength(2), WAIT);
    expect(gh.queries()[1]!.join(" ")).not.toContain("404");
  });

  it("asks again only once a status is no longer current, showing it meanwhile", async () => {
    const { pr, project, settled } = board();
    const item = pr("a", ["1"]);
    await settled();
    for (let i = 0; i < 5; i++) expect((await project()).pending).toBe(false);
    expect(gh.queries()).toHaveLength(1);
    gh.set({ ...GITHUB, prs: { "github.com/ada/app#1": ["MERGED", false, "SUCCESS"] } });
    later(PR_FRESH_MS + 1);
    expect(await project()).toEqual({ items: { [item.id]: [{ number: 1, state: "open", checks: "passing" }] }, pending: true });
    await vi.waitFor(async () => expect((await project()).items[item.id]).toEqual([{ number: 1, state: "merged", checks: "passing" }]), WAIT);
    expect(gh.queries()).toHaveLength(2);
  });

  it("drops a status GitHub no longer confirms, and waits longer after each failure", async () => {
    const { pr, project, settled } = board();
    const item = pr("a", ["1"]);
    await settled();
    gh.set({ ...GITHUB, offline: true });
    later(PR_FRESH_MS + 1);
    expect((await settled())[item.id]).toHaveLength(1);
    expect(gh.queries()).toHaveLength(2);
    later(59_000);
    expect((await project()).pending).toBe(false);
    later(2_000);
    expect((await project()).pending).toBe(true);
    await settled();
    later(61_000);
    expect((await project()).pending).toBe(false);
    later(PR_KEEP_MS);
    expect((await project()).items).toEqual({});
  });

  it("shows nothing, without an error, when gh is missing or not signed in, and does not keep trying", async () => {
    const { pr, project, settled } = board();
    pr("a", ["1"]);
    gh.set({ ...GITHUB, hosts: [] });
    expect(await settled()).toEqual({});
    expect(gh.queries()).toEqual([]);
    expect(gh.checks()).toHaveLength(1);
    gh.remove();
    later(PR_MISSING_MS + 1);
    expect((await project()).pending).toBe(true);
    expect(await settled()).toEqual({});
    expect((await project()).pending).toBe(false);
  });

  it("asks nothing of a host gh is not signed in to, whatever address a ref has", async () => {
    const { pr, settled } = board();
    pr("a", ["https://evil.example/ada/app/pull/1"]);
    expect(await settled()).toEqual({});
    expect(gh.lines().map((l) => l.args)).toEqual([["auth", "status", "--hostname", "evil.example"]]);
  });

  it("has nothing for a number in a project without a repository on a git host", async () => {
    const { services, root, project } = setup();
    closes.push(services.prs.close);
    const other = services.projects.create({ name: "bare", path: gitRepo(mkdirs(root, "bare")) });
    services.items.create({ projectId: other.id, title: "a", refs: [{ type: "pr", target: "1" }] });
    expect(await services.prs.forProject(other.id)).toEqual({ items: {}, pending: false });
    expect(await services.prs.forProject(project.id)).toEqual({ items: {}, pending: false });
    expect(gh.lines()).toEqual([]);
  });

  it("runs at most two processes, however many repositories, and asks about at most a hundred pull requests", async () => {
    const { pr, project, settled } = board();
    gh.set({ ...GITHUB, delay: 60 });
    pr("repositories", Array.from({ length: 6 }, (_, i) => `https://github.com/ada/r${i}/pull/1`));
    for (let n = 0; n < 120; n += 40) pr("many", Array.from({ length: 40 }, (_, i) => String(n + i + 1)));
    await project();
    await settled();
    let running = 0;
    let most = 0;
    for (const line of gh.lines()) {
      if (line.start) most = Math.max(most, ++running);
      if (line.end) running--;
    }
    expect(most).toBe(2);
    const asked = gh.queries().flatMap((args) => args.join(" ").match(/pullRequest\(/g) ?? []);
    expect(asked).toHaveLength(MAX_BOARD_PRS);
  });

  it("gives agents a status only when it is known, and asks nothing for it", async () => {
    const { pr, settled, services } = board();
    const item = pr("a", ["1"], { refs: [{ type: "pr", target: "1" }, { type: "url", target: "https://a.dev/" }] });
    expect(await services.prs.withKnown(item.refs, item.projectId)).toEqual(item.refs);
    expect(gh.lines()).toEqual([]);
    await settled();
    const [first, second] = await services.prs.withKnown(item.refs, item.projectId);
    expect(first!.pr).toEqual({ number: 1, state: "open", checks: "passing" });
    expect(second).toEqual(item.refs[1]);
    // The board still shows it while it asks again; an agent, who cannot see its age, gets none.
    const asked = gh.lines().length;
    later(PR_FRESH_MS + 1);
    expect(await services.prs.withKnown(item.refs, item.projectId)).toEqual(item.refs);
    expect(gh.lines()).toHaveLength(asked);
  });

  it("keeps what it knew of a pull request GitHub fails on, without calling it current", async () => {
    const { pr, project, settled, services } = board();
    const item = pr("a", ["1", "2"]);
    const before = await settled();
    gh.set({ ...GITHUB, errors: { "github.com/ada/app#1": "INTERNAL" } });
    later(PR_FRESH_MS + 1);
    await project();
    expect(await settled()).toEqual(before);
    expect(gh.queries()).toHaveLength(2);
    expect((await services.prs.withKnown(item.refs, item.projectId)).map((r) => r.pr?.number)).toEqual([undefined, 2]);
    later(PR_KEEP_MS);
    expect((await project()).items[item.id]).toEqual([{ number: 2, state: "draft", checks: "running" }]);
  });

  it("shows nothing for a state it does not know", async () => {
    const { pr, settled } = board();
    gh.set({ ...GITHUB, prs: { "github.com/ada/app#1": ["constructor"], "github.com/ada/app#2": ["OPEN", false, "toString"] } });
    const item = pr("a", ["1", "2"]);
    expect(await settled()).toEqual({ [item.id]: [{ number: 2, state: "open", checks: null }] });
  });

  it("has no repository for a number in a project without one, even when slate's folder is inside a repository", async () => {
    // As when the home folder is kept in git.
    const home = tempDir();
    withRemotes(home, { origin: "git@github.com:ada/app.git" });
    const s = setup({ projectsRoot: path.join(home, ".slate", "projects") });
    closes.push(s.services.prs.close);
    const trip = s.services.projects.create({ name: "Trip" });
    const item = s.services.items.create({ projectId: trip.id, title: "a", refs: [{ type: "pr", target: "1" }, { type: "pr", target: "https://github.com/ada/other/pull/1" }] });
    await vi.waitFor(async () => expect((await s.services.prs.forItem(item.id)).pending).toBe(false), WAIT);
    expect((await s.services.prs.forItem(item.id)).refs).toEqual({ [item.refs[1]!.id]: { number: 1, state: "open", checks: "failing" } });
  });

  it("takes no harm from an answer no GitHub would give", async () => {
    const stray: unknown[] = [];
    const note = (err: unknown) => stray.push(err);
    process.on("unhandledRejection", note);
    try {
      for (const raw of [
        '{"data":{"repository":{"p1":null}},"errors":[{"type":"NOT_FOUND","path":[{"toString":1},{"toString":1}]}]}',
        '{"data":{"repository":null},"errors":[{"type":"NOT_FOUND","path":[{"toString":1}]},null,7]}',
        '{"data":{"repository":{"p1":{"state":"OPEN","commits":{"nodes":7}}}},"errors":"none"}',
        '[]',
      ]) {
        const { pr, settled } = board();
        gh.set({ ...GITHUB, raw });
        const item = pr("a", ["1"]);
        expect((await settled())[item.id]?.[0]?.checks ?? null, raw).toBeNull();
      }
      await sleep(20);
      expect(stray).toEqual([]);
    } finally {
      process.off("unhandledRejection", note);
    }
  });

  const alive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  /** Waits without vitest's timers, which a test here replaces. */
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 250 && !done(); i++) await sleep(20);
    expect(done()).toBe(true);
  };

  it("stops the running process and its child when closed", async () => {
    const { pr, project, services } = board();
    gh.set({ ...GITHUB, hang: true });
    pr("a", ["1"]);
    await project();
    await until(() => gh.pids().length === 2);
    expect(gh.pids().map(alive)).toEqual([true, true]);
    services.prs.close();
    expect(await project()).toEqual({ items: {}, pending: false });
    await until(() => !gh.pids().some(alive));
  });

  it("stops a process that takes too long, and its child", async () => {
    gh.set({ ...GITHUB, hang: true });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const answer = readPrs({ host: "github.com", owner: "ada", name: "app" }, [1]);
    await until(() => gh.pids().length === 2);
    vi.advanceTimersByTime(GH_TIMEOUT_MS);
    expect(await answer).toBeNull();
    await until(() => !gh.pids().some(alive));
  });
});
