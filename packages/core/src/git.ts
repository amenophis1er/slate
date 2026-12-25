/**
 * Read-only access to a project's git history, in-process and without a shell (SPEC section 10):
 * isomorphic-git reads the object database through node:fs. Every function degrades to "nothing
 * found" (null or []) when the path is missing, is not a repository, or the repository is broken.
 */
import fs from "node:fs";
import path from "node:path";
import { type GhRepo, repoFromRemote } from "./gh.js";
import { mentionsIn } from "./mentions.js";

type Git = typeof import("isomorphic-git");
let loaded: Promise<Git> | undefined;
/** Loaded on first use, so processes that never read git (the stdio proxy, the CLI) do not parse it. */
// isomorphic-git is CommonJS under the node condition; a bundled dynamic import exposes it only as `default`.
const lib = (): Promise<Git> => (loaded ??= import("isomorphic-git").then((m) => ("log" in m ? m : (m as { default: Git }).default)));

export interface CommitInfo {
  sha: string;
  shortSha: string;
  /** First line of the commit message. */
  subject: string;
  /** Author name. */
  author: string;
  /** Author date, ISO-8601 UTC. */
  date: string;
}

export interface MentioningCommit extends CommitInfo {
  /** The id from the query that the message mentions. */
  itemId: string;
  /** The message marks the mention as only part of the item's work (`slate: SLT-42 (part)`). */
  partial: boolean;
  /** A `slate:` line names the item, not only the text. */
  trailer: boolean;
}

export interface FindOptions {
  /** How many commits to walk back from HEAD. */
  limit?: number;
}

export const GIT_CACHE_TTL_MS = 15_000;
export const DEFAULT_COMMIT_SCAN = 500;
const MAX_COMMIT_SCAN = 5000;
const SHORT = 7;

/** Where git keeps a repository's data. `gitdir` holds objects and refs; `headDir` holds this checkout's HEAD. */
interface Repo {
  gitdir: string;
  headDir: string;
}

interface RawCommit {
  sha: string;
  message: string;
  author: string;
  timestamp: number;
}

interface CacheEntry {
  head: string;
  at: number;
  walks: Map<number, Promise<RawCommit[]>>;
  shas: Map<string, Promise<CommitInfo | null>>;
}

const cache = new Map<string, CacheEntry>();

/** Drops every cached walk and lookup. */
export function clearGitCache(): void {
  cache.clear();
  diffs.clear();
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function valid(repo: Repo): Repo | null {
  return isFile(path.join(repo.headDir, "HEAD")) && isDir(path.join(repo.gitdir, "objects")) ? repo : null;
}

/** A `.git` file (worktree or submodule) points at its gitdir; a worktree's gitdir names the shared one in `commondir`. */
function fromGitFile(dotgit: string): Repo | null {
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotgit, "utf8"));
  if (!match?.[1]) return null;
  const headDir = path.resolve(path.dirname(dotgit), match[1]);
  const commondir = path.join(headDir, "commondir");
  const gitdir = isFile(commondir) ? path.resolve(headDir, fs.readFileSync(commondir, "utf8").trim()) : headDir;
  return valid({ gitdir, headDir });
}

/** The branch checked out at `repoPath` (`slate/SLT-42-ship-importer`), or null when HEAD is detached or there is no repository. Worktrees read their own HEAD. */
export function currentBranch(repoPath: string): string | null {
  const repo = locateRepo(repoPath);
  if (!repo) return null;
  try {
    const head = fs.readFileSync(path.join(repo.headDir, "HEAD"), "utf8").trim();
    return /^ref: refs\/heads\/(.+)$/.exec(head)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Shas reachable from the repository's default branch (`origin/HEAD`, else `main`, else `master`),
 * at most `limit` walked back. Empty when there is no repository or no such branch.
 */
export async function defaultBranchShas(repoPath: string, limit = DEFAULT_COMMIT_SCAN): Promise<Set<string>> {
  const repo = locateRepo(repoPath);
  if (!repo) return new Set();
  const git = await lib();
  for (const ref of ["refs/remotes/origin/HEAD", "refs/heads/main", "refs/heads/master"]) {
    try {
      const oid = await git.resolveRef({ fs, gitdir: repo.gitdir, ref });
      const log = await git.log({ fs, gitdir: repo.gitdir, ref: oid, depth: Math.min(limit, MAX_COMMIT_SCAN) });
      return new Set(log.map((c) => c.oid));
    } catch {}
  }
  return new Set();
}

/** The item key a `slate start` branch names: `slate/SLT-42-ship-importer` → `SLT-42`. */
export function keyFromBranch(branch: string | null): string | null {
  return (branch && /^slate\/([A-Za-z]{2,5}-\d{1,9})(?:-|$)/.exec(branch)?.[1]?.toUpperCase()) || null;
}

/** Finds the repository containing `repoPath`: a `.git` dir or file in it or an ancestor, or `repoPath` itself when bare. */
export function locateRepo(repoPath: string): Repo | null {
  try {
    const start = path.resolve(repoPath);
    if (!isDir(start)) return null;
    if (isFile(path.join(start, "HEAD")) && isDir(path.join(start, "refs"))) {
      const bare = valid({ gitdir: start, headDir: start });
      if (bare) return bare;
    }
    for (let dir = start; ; dir = path.dirname(dir)) {
      const dotgit = path.join(dir, ".git");
      let stat: fs.Stats | undefined;
      try {
        stat = fs.statSync(dotgit);
      } catch {
        stat = undefined;
      }
      if (stat?.isDirectory()) return valid({ gitdir: dotgit, headDir: dotgit });
      if (stat?.isFile()) return fromGitFile(dotgit);
      if (path.dirname(dir) === dir) return null;
    }
  } catch {
    return null;
  }
}

/**
 * The GitHub repository a checkout's pull requests are in, from its remotes in the order gh prefers them: the one chosen with
 * `gh repo set-default`, else `upstream` (a fork's pull requests are there), `github`, `origin`, then any other.
 * Unlike gh, it does not pass over a remote on a host gh is not signed in to.
 */
export async function remoteRepo(repoPath: string): Promise<GhRepo | null> {
  const repo = locateRepo(repoPath);
  if (!repo) return null;
  try {
    const git = await lib();
    const remotes = (await git.listRemotes({ fs, gitdir: repo.gitdir })).flatMap(({ remote, url }) => {
      const found = repoFromRemote(url);
      return found ? [{ remote, found }] : [];
    });
    for (const { remote, found } of remotes) {
      const chosen: unknown = await git.getConfig({ fs, gitdir: repo.gitdir, path: `remote.${remote}.gh-resolved` });
      // "base" is this remote's repository; otherwise it is "owner/name" on the same host.
      if (chosen) return chosen === "base" ? found : repoFromRemote(`https://${found.host}/${String(chosen)}`);
    }
    const named = ["upstream", "github", "origin"].flatMap((name) => remotes.filter((r) => r.remote === name));
    return (named[0] ?? remotes[0])?.found ?? null;
  } catch {
    return null;
  }
}

/** The commit HEAD points at, or null for an unborn branch or unreadable HEAD. */
async function headOf(repo: Repo): Promise<string | null> {
  let head: string;
  try {
    head = fs.readFileSync(path.join(repo.headDir, "HEAD"), "utf8").trim();
  } catch {
    return null;
  }
  const symbolic = /^ref:\s*(\S+)$/.exec(head);
  if (!symbolic) return /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(head) ? head : null;
  // Failing to load the library is a bug, not a property of the repository: let it surface.
  const git = await lib();
  return git.resolveRef({ fs, gitdir: repo.gitdir, ref: symbolic[1]! }).catch(() => null);
}

/** The commit a local branch is at, or null: no repository, no such branch, or no branch's name. Reads two small files at most. */
export function branchTip(repoPath: string, branch: string): string | null {
  // As git has it, and never a path out of refs/heads.
  if (!/^[^\s~^:?*[\\\x00-\x20\x7f]+$/.test(branch) || /(^|\/)\.|\.\.|\/\/|^\/|\/$|@\{/.test(branch)) return null;
  const repo = locateRepo(repoPath);
  if (!repo) return null;
  const sha = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
  const read = (file: string) => {
    try {
      return fs.readFileSync(path.join(repo.gitdir, file), "utf8");
    } catch {
      return null;
    }
  };
  const loose = read(`refs/heads/${branch}`)?.trim();
  if (loose) return sha.test(loose) ? loose : null;
  const line = read("packed-refs")
    ?.split("\n")
    .find((l) => l.endsWith(` refs/heads/${branch}`));
  const packed = line?.slice(0, line.indexOf(" "));
  return packed && sha.test(packed) ? packed : null;
}

/** The commit checked out at `repoPath` (a worktree reads its own HEAD), or null without a repository or a first commit. Reads files only. */
export async function headCommit(repoPath: string): Promise<string | null> {
  const repo = locateRepo(repoPath);
  return repo ? headOf(repo) : null;
}

/** The cache entry for a repository at its current HEAD; a moved HEAD or an expired entry starts over. */
async function entryFor(repo: Repo): Promise<CacheEntry | null> {
  const head = await headOf(repo);
  if (!head) return null;
  const now = Date.now();
  const existing = cache.get(repo.gitdir);
  if (existing && existing.head === head && now - existing.at < GIT_CACHE_TTL_MS) return existing;
  const entry: CacheEntry = { head, at: now, walks: new Map(), shas: new Map() };
  cache.set(repo.gitdir, entry);
  return entry;
}

function info(sha: string, message: string, author: string, timestamp: number): CommitInfo {
  return {
    sha,
    shortSha: sha.slice(0, SHORT),
    subject: message.split("\n", 1)[0]!.trim(),
    author,
    date: new Date(timestamp * 1000).toISOString(),
  };
}

/**
 * Resolves a full or abbreviated sha in the repository at `repoPath`. Null when the path is not a
 * repository, the sha is malformed, ambiguous or unknown, or the object is not a commit.
 */
export async function resolveCommit(repoPath: string, sha: string): Promise<CommitInfo | null> {
  const wanted = sha.trim().toLowerCase();
  if (!/^[0-9a-f]{4,64}$/.test(wanted)) return null;
  const repo = locateRepo(repoPath);
  if (!repo) return null;
  const entry = await entryFor(repo);
  const lookup = async (): Promise<CommitInfo | null> => {
    const git = await lib();
    try {
      const oid = wanted.length >= 40 ? wanted : await git.expandOid({ fs, gitdir: repo.gitdir, oid: wanted });
      const { commit } = await git.readCommit({ fs, gitdir: repo.gitdir, oid });
      return info(oid, commit.message, commit.author.name, commit.author.timestamp);
    } catch {
      return null;
    }
  };
  if (!entry) return lookup();
  let pending = entry.shas.get(wanted);
  if (!pending) {
    pending = lookup();
    entry.shas.set(wanted, pending);
  }
  return pending;
}

async function walk(repo: Repo, entry: CacheEntry, limit: number): Promise<RawCommit[]> {
  let pending = entry.walks.get(limit);
  if (!pending) {
    pending = lib().then((git) =>
      git
        .log({ fs, gitdir: repo.gitdir, ref: entry.head, depth: limit })
        .then((log) => log.map((c) => ({ sha: c.oid, message: c.commit.message, author: c.commit.author.name, timestamp: c.commit.author.timestamp })))
        .catch((): RawCommit[] => []),
    );
    entry.walks.set(limit, pending);
  }
  return pending;
}

/** Whether a path under a directory is git-ignored; `rel` is relative to that directory with `/` separators. */
export type IgnoreCheck = (rel: string, isDirectory: boolean) => Promise<boolean>;

/**
 * Reads ignore rules for paths under `dir` as git does: the `.gitignore` files from the work tree
 * root down and the repository's `info/exclude`. The work tree is the nearest ancestor with a `.git`
 * directory or file (`dir` itself when there is none, so its own `.gitignore` still applies).
 * Directories are checked with a trailing slash, so `dist/` rules match them; a rule for a directory
 * in a nested `.gitignore` is caught on the files inside it. An unreadable rule file ignores nothing.
 */
export async function ignoreChecker(dir: string): Promise<IgnoreCheck> {
  const git = await lib();
  let workTree = path.resolve(dir);
  for (let d = workTree; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, ".git"))) {
      workTree = d;
      break;
    }
    if (path.dirname(d) === d) break;
  }
  const gitdir = locateRepo(workTree)?.gitdir ?? path.join(workTree, ".git");
  const prefix = path.relative(workTree, path.resolve(dir)).split(path.sep).join("/");
  return (rel, isDirectory) => {
    const filepath = (prefix ? `${prefix}/${rel}` : rel) + (isDirectory ? "/" : "");
    return git.isIgnored({ fs, dir: workTree, gitdir, filepath }).catch(() => false);
  };
}

/**
 * Commits reachable from HEAD (newest first, at most `limit` walked) whose message mentions any of
 * `ids` as a whole token (item keys such as `SLT-42` in any case; see mentions.ts). A commit mentioning two ids appears once per id,
 * with `partial` when it marks that mention `(part)` and `trailer` when a `slate:` line names it. Shallow clones stop at their boundary.
 */
export async function findCommitsMentioning(repoPath: string, ids: string[], options: FindOptions = {}): Promise<MentioningCommit[]> {
  const wanted = new Set(ids.filter((id) => id.length > 0));
  if (wanted.size === 0) return [];
  const limit = Math.max(1, Math.min(MAX_COMMIT_SCAN, Math.floor(options.limit ?? DEFAULT_COMMIT_SCAN)));
  const repo = locateRepo(repoPath);
  if (!repo) return [];
  const entry = await entryFor(repo);
  if (!entry) return [];
  const out: MentioningCommit[] = [];
  for (const c of await walk(repo, entry, limit)) {
    for (const [id, { partial, trailer }] of mentionsIn(c.message, wanted)) out.push({ itemId: id, partial, trailer, ...info(c.sha, c.message, c.author, c.timestamp) });
  }
  return out;
}

/** The files a commit changed, against its first parent (every file for a root commit), repository-relative with `/`. */
export interface ChangedFiles {
  files: string[];
  /** The commit changed more than the cap; `files` holds the first ones found. */
  truncated: boolean;
}

/** A commit changing more files than this is cut short: a vendored drop or a mass rename says little about components. */
export const MAX_CHANGED_FILES = 2000;
/** Diffs kept in memory; commits are immutable, so an entry never goes stale, only old. */
const MAX_DIFFS = 20_000;
const diffs = new Map<string, Promise<ChangedFiles | null>>();

/** The directory a repository's paths are relative to: the nearest ancestor of `repoPath` with a `.git` dir or file. Null for a bare repository or none. */
export function workTreeOf(repoPath: string): string | null {
  try {
    for (let dir = path.resolve(repoPath); ; dir = path.dirname(dir)) {
      if (fs.existsSync(path.join(dir, ".git"))) return dir;
      if (path.dirname(dir) === dir) return null;
    }
  } catch {
    return null;
  }
}

async function diffCommit(git: Git, gitdir: string, sha: string, max: number, cache: object): Promise<ChangedFiles | null> {
  let parent: string | undefined;
  try {
    const { commit } = await git.readCommit({ fs, gitdir, oid: sha, cache });
    parent = commit.parent[0];
  } catch {
    return null;
  }
  const files: string[] = [];
  let truncated = false;
  const trees = parent ? [git.TREE({ ref: parent }), git.TREE({ ref: sha })] : [git.TREE({ ref: sha })];
  try {
    await git.walk({
      fs,
      gitdir,
      cache,
      trees,
      // One child at a time, so a commit past the cap stops reading trees at once.
      iterate: async (walk, children) => {
        const out: unknown[] = [];
        for (const child of children) {
          if (truncated) break;
          out.push(await walk(child));
        }
        return out;
      },
      map: async (filepath, entries) => {
        if (filepath === ".") return true;
        const [a, b] = parent ? entries : [null, entries[0] ?? null];
        // Same object on both sides: nothing below it changed, so the subtree is not read.
        if (a && b && (await a.oid()) === (await b.oid())) return null;
        const types = await Promise.all([a?.type(), b?.type()]);
        if (types.some((t) => t === "blob" || t === "commit")) {
          if (files.length >= max) {
            truncated = true;
            return null;
          }
          files.push(filepath);
        }
        return types.includes("tree") ? true : null;
      },
      reduce: async () => undefined,
    });
  } catch {
    return null;
  }
  return { files: files.sort(), truncated };
}

/**
 * The files each commit changed against its first parent, by sha (missing when the sha is not a
 * commit of the repository at `repoPath`). Diffs are cached per sha, since a commit never changes;
 * a commit changing more than `max` files reports the first `max` and `truncated`.
 */
export async function changedFiles(repoPath: string, shas: string[], max = MAX_CHANGED_FILES): Promise<Map<string, ChangedFiles>> {
  const out = new Map<string, ChangedFiles>();
  const repo = locateRepo(repoPath);
  if (!repo || shas.length === 0) return out;
  const git = await lib();
  // One object cache for the batch: packfile indexes are read once, not once per commit.
  const cache = {};
  for (const sha of new Set(shas)) {
    const key = `${repo.gitdir}\u0000${sha}\u0000${max}`;
    let pending = diffs.get(key);
    if (!pending) {
      pending = /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha) ? diffCommit(git, repo.gitdir, sha, max, cache) : Promise.resolve(null);
      diffs.set(key, pending);
      while (diffs.size > MAX_DIFFS) diffs.delete(diffs.keys().next().value!);
    }
    const found = await pending;
    if (found) out.set(sha, found);
    else diffs.delete(key);
  }
  return out;
}
