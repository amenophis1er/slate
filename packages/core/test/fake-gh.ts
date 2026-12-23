import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** How the fake `gh` answers; its processes read it anew each time. */
export interface FakeGhState {
  /** Hosts it is signed in to. */
  hosts: string[];
  /** Pull requests by `host/owner/name#number`: [state, isDraft, checks rollup]. */
  prs: Record<string, [state: string, draft?: boolean, checks?: string | null]>;
  /** Answer nothing and fail, as when offline. */
  offline?: boolean;
  /** GraphQL errors for single pull requests, by the same key. */
  errors?: Record<string, string>;
  /** Be a wrapper that waits for a child of its own, and never answers. */
  hang?: boolean;
  /** What a query prints, word for word. */
  raw?: string;
  /** Milliseconds before a query answers. */
  delay?: number;
}

const SCRIPT = `
const fs = require("node:fs"), path = require("node:path");
const state = JSON.parse(fs.readFileSync(path.join(__dirname, "state.json"), "utf8"));
const args = process.argv.slice(2);
const log = (line) => fs.appendFileSync(path.join(__dirname, "log.jsonl"), JSON.stringify(line) + "\\n");
const host = args[args.indexOf("--hostname") + 1];
if (args[0] === "auth") {
  log({ args });
  if (!state.hosts.includes(host)) { console.error("You are not logged into any accounts on " + host); process.exit(1); }
  console.log(host + "\\n  \\u2713 Logged in to " + host + " account ada (keyring)\\n  - Token: gho_************");
  process.exit(0);
}
const field = (name) => args.find((a) => a.startsWith(name + "=")).slice(name.length + 1);
log({ args, start: Date.now(), pid: process.pid });
if (state.hang) {
  const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
  log({ pid: child.pid });
}
else setTimeout(() => {
  if (state.offline) { log({ end: Date.now() }); console.error("error connecting to " + host); process.exit(1); }
  if (state.raw !== undefined) { log({ end: Date.now() }); process.stdout.write(state.raw); return; }
  const repository = {}, errors = [];
  for (const [, alias, number] of field("query").matchAll(/(p\\d+):pullRequest\\(number:(\\d+)\\)/g)) {
    const pr = state.prs[host + "/" + field("owner") + "/" + field("name") + "#" + number];
    const failure = state.errors?.[host + "/" + field("owner") + "/" + field("name") + "#" + number];
    if (failure) { repository[alias] = null; errors.push({ type: failure, path: ["repository", alias] }); continue; }
    if (!pr) { repository[alias] = null; errors.push({ type: "NOT_FOUND", path: ["repository", alias] }); continue; }
    repository[alias] = { state: pr[0], isDraft: !!pr[1], commits: { nodes: [{ commit: { statusCheckRollup: pr[2] ? { state: pr[2] } : null } }] } };
  }
  log({ end: Date.now() });
  process.stdout.write(JSON.stringify({ data: { repository }, ...(errors.length ? { errors } : {}) }));
  if (errors.length) { console.error("gh: Could not resolve to a PullRequest"); process.exitCode = 1; }
}, state.delay ?? 0);
`;

/** A `gh` alone on PATH (nothing else is found there, the real one least of all) that logs each call. */
export function fakeGh(initial: FakeGhState) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-gh-")));
  const before = process.env.PATH;
  const log = path.join(dir, "log.jsonl");
  const set = (state: FakeGhState) => writeFileSync(path.join(dir, "state.json"), JSON.stringify(state));
  const bin = path.join(dir, "gh");
  set(initial);
  writeFileSync(bin, `#!${process.execPath}\n${SCRIPT}`);
  chmodSync(bin, 0o755);
  process.env.PATH = dir;
  const lines = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []).map((l) => JSON.parse(l) as { args?: string[]; start?: number; end?: number; pid?: number });
  return {
    set,
    lines,
    queries: () => lines().flatMap((l) => (l.args?.[0] === "api" ? [l.args] : [])),
    checks: () => lines().flatMap((l) => (l.args?.[0] === "auth" ? [l.args] : [])),
    pids: () => lines().flatMap((l) => l.pid ?? []),
    remove: () => rmSync(bin),
    restore: () => {
      process.env.PATH = before;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Makes `dir` a repository whose config names these remotes; enough for reading them. */
export function withRemotes(dir: string, remotes: Record<string, string>, extra = ""): void {
  const git = path.join(dir, ".git");
  mkdirSync(path.join(git, "objects"), { recursive: true });
  mkdirSync(path.join(git, "refs"), { recursive: true });
  writeFileSync(path.join(git, "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(path.join(git, "config"), Object.entries(remotes).map(([name, url]) => `[remote "${name}"]\n\turl = ${url}\n`).join("") + extra);
}
