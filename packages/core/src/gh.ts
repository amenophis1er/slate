/**
 * Pull request status, read through the user's own GitHub CLI (SPEC section 10): `gh` is spawned without a
 * shell, only to read, and its sign-in stays its own (no token is asked for, kept or logged). Everything
 * degrades to null when gh is missing, not signed in, offline or slow.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { homedir } from "node:os";
import type { PrStatus } from "./types.js";

/** A repository on a GitHub host, lowercased, as GitHub compares them. */
export interface GhRepo {
  host: string;
  owner: string;
  name: string;
}

/** How long one gh process may take. */
export const GH_TIMEOUT_MS = 10_000;
const MAX_OUTPUT = 1024 * 1024;

// These become arguments and addresses. None can start with a dash, so none can be read as an option.
const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
const OWNER = /^[a-z0-9_][a-z0-9_-]*$/;
const NAME = /^[a-z0-9_.][a-z0-9_.-]*$/;
/** GraphQL's Int; one number past it would fail the query for every other pull request in it. */
const MAX_NUMBER = 2 ** 31 - 1;

function repoOf(host: string, owner: string, name: string): GhRepo | null {
  const repo = { host: host.toLowerCase().replace(/^(www|ssh)\.github\.com$/, "github.com"), owner: owner.toLowerCase(), name: name.toLowerCase() };
  return HOST.test(repo.host) && OWNER.test(repo.owner) && NAME.test(repo.name) ? repo : null;
}

/** The repository a git remote points at: `https://host/o/r.git`, `ssh://git@host/o/r` or `git@host:o/r`. */
export function repoFromRemote(remote: string): GhRepo | null {
  const m =
    /^(?:https?|ssh|git):\/\/(?:[^/@]*@)?([^/:@]+)(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(remote) ??
    /^(?:[^/@:]+@)?([^/:@]+):\/?([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(remote);
  return m && repoOf(m[1]!, m[2]!, m[3]!);
}

export function prNumber(text: string): number | null {
  const n = /^\d{1,10}$/.test(text) ? Number(text) : 0;
  return n >= 1 && n <= MAX_NUMBER ? n : null;
}

/** The pull request an address names (`https://host/o/r/pull/42`, also `…/pull/42/files`), or null for any other. */
export function prFromUrl(address: string): { repo: GhRepo; number: number } | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  // gh knows hosts by name alone, so an address with a port or a sign-in is no pull request it can read.
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password) return null;
  const m = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/|$)/.exec(url.pathname);
  const repo = m && repoOf(url.hostname, m[1]!, m[2]!);
  const number = m && prNumber(m[3]!);
  return repo && number ? { repo, number } : null;
}

/** Stops gh and whatever it started: `gh` may be a wrapper (a version manager's) whose child does the work. */
function killTree(child: ChildProcess): void {
  try {
    if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGKILL");
    else child.kill("SIGKILL");
  } catch {
    // Already gone.
  }
}

/** Runs gh and gives what it printed, whatever its exit code; null when it could not run or took too long. */
function gh(args: string[], signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) return Promise.resolve(null);
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1", GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" };
  // Settings for a person at a terminal, which would put colours or a request log in what is parsed here.
  for (const name of ["GH_FORCE_TTY", "CLICOLOR_FORCE", "GH_DEBUG", "DEBUG"]) delete env[name];
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      // detached: a process group of its own, which killTree stops as one.
      child = spawn("gh", args, { cwd: homedir(), env, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true });
    } catch {
      // Most reasons a process cannot start arrive as an error event; the rest are thrown.
      return resolve(null);
    }
    const finish = (output: string | null) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      resolve(output);
    };
    const stop = () => {
      killTree(child);
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish(null);
    };
    const timer = setTimeout(stop, GH_TIMEOUT_MS);
    signal?.addEventListener("abort", stop, { once: true });
    let size = 0;
    const collect = (chunks: Buffer[]) => (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_OUTPUT) stop();
      else chunks.push(chunk);
    };
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout?.on("data", collect(out));
    child.stderr?.on("data", collect(err));
    child.on("error", () => finish(null));
    // `gh auth status` wrote to stderr before gh 2.40. No exit code: something else stopped it.
    child.on("close", (code) => finish(code === null ? null : Buffer.concat(out.length > 0 ? out : err).toString("utf8")));
  });
}

/**
 * Whether gh is signed in to `host`. Asked before anything else goes there: a pr ref can name any host, and gh would
 * send a token from its environment (GH_ENTERPRISE_TOKEN) to whichever it is told to call. For a host it does not know,
 * this makes no request. The text is read rather than the exit code, which is also 1 when only another account of
 * the host has expired.
 */
export async function ghSignedIn(host: string, signal?: AbortSignal): Promise<boolean> {
  const output = await gh(["auth", "status", "--hostname", host], signal);
  return !!output && output.toLowerCase().includes(`logged in to ${host} `);
}

// Maps, so a word GitHub does not send today finds nothing rather than an object's own property.
const STATES = new Map<unknown, PrStatus["state"]>([["OPEN", "open"], ["MERGED", "merged"], ["CLOSED", "closed"]]);
const CHECKS = new Map<unknown, PrStatus["checks"]>([["SUCCESS", "passing"], ["FAILURE", "failing"], ["ERROR", "failing"], ["PENDING", "running"], ["EXPECTED", "running"]]);

interface PrNode {
  state: string;
  isDraft: boolean;
  commits?: { nodes?: ({ commit?: { statusCheckRollup?: { state?: string } | null } } | null)[] | null } | null;
}

interface Answer {
  data?: { repository?: Record<string, PrNode | null> | null } | null;
  errors?: { type?: string; path?: unknown[] }[];
}

/**
 * The status of several pull requests of one repository, in one query (`gh pr view` reads one per process, and
 * `gh pr list` only the newest). A number maps to null when there is no such pull request for the user, and is absent
 * when GitHub failed on that one; the whole result is null when GitHub could not be asked.
 */
export async function readPrs(repo: GhRepo, numbers: number[], signal?: AbortSignal): Promise<Map<number, PrStatus | null> | null> {
  const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${numbers.map((n) => `p${n}:pullRequest(number:${n}){...pr}`).join(" ")}}} fragment pr on PullRequest{state isDraft commits(last:1){nodes{commit{statusCheckRollup{state}}}}}`;
  // --raw-field: gh takes the value as it is, where --field would read a file for "@name".
  const fields = [`query=${query}`, `owner=${repo.owner}`, `name=${repo.name}`].flatMap((f) => ["--raw-field", f]);
  const output = await gh(["api", "graphql", "--hostname", repo.host, ...fields], signal);
  if (output === null) return null;
  let answer: Answer | null;
  try {
    // gh exits 1 when any one of them is not found, and still prints the others.
    answer = JSON.parse(output) as Answer | null;
  } catch {
    return null;
  }
  const errors = Array.isArray(answer?.errors) ? answer.errors : [];
  /** Whether GitHub says there is nothing at this path: the repository, or one alias in it. */
  const missing = (...at: string[]) => errors.some((e) => e?.type === "NOT_FOUND" && Array.isArray(e.path) && e.path.length === at.length && at.every((name, i) => e.path![i] === name));
  const repository = answer?.data?.repository;
  if (!repository) return missing("repository") ? new Map(numbers.map((n) => [n, null])) : null;
  const out = new Map<number, PrStatus | null>();
  for (const number of numbers) {
    const node = repository[`p${number}`];
    const state = STATES.get(node?.state);
    if (state) out.set(number, { number, state: state === "open" && node?.isDraft ? "draft" : state, checks: CHECKS.get(node?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state) ?? null });
    else if (missing("repository", `p${number}`)) out.set(number, null);
  }
  return out;
}
