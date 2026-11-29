import type { Board, Context, ItemSummary, ProjectDetail } from "@slate/core";
import { ApiError, api } from "./http.js";
import { type Runner, run } from "./run.js";

/**
 * `slate shipped [<ref>]`: what `<ref>` carries is out, so the items its commits name are done.
 *
 * The commits are the ones new in `<ref>`: reachable from it and not from `since` (default: the tag
 * before it). Every item of the cwd's project that one of them names, and that is not in a done
 * column yet, moves to the first done column with the newest such commit attached. A commit that
 * marks its mention `(part)` (`slate: SLT-42 (part)`), and a revert or reapply, finish nothing. Tags
 * are any tag, or those matching git config `slate.releaseTags` (a glob, as `git describe --match`
 * takes). Read from the repository at cwd with git; the moves go through the server like `slate done`.
 */
export interface ShippedOptions {
  /** A tag, branch or sha. Default: the newest tag reachable from HEAD. */
  ref?: string;
  /** Where the commits start (exclusive). Default: the newest tag reachable from the commit before `ref`. */
  since?: string;
  /** Change nothing; exit 3 when items are left to move. */
  check: boolean;
  /** Change nothing; say what would move. */
  dryRun: boolean;
}

export interface ShippedResult {
  lines: string[];
  /** 0, or 3 from `check` when items are left, or 1 when a move failed. */
  code: number;
}

/** `check` found items the shipped commits name that are not done. */
export const SHIPPED_PENDING = 3;
/** Git config: the glob release tags match (`v*`), so other tags neither are nor cut a release. */
export const RELEASE_TAGS_KEY = "slate.releaseTags";
/** A commit that undoes or redoes another one: it names that commit's items but finishes none. */
const UNDOING = /^(Revert|Reapply) "/;
/** Commits read per run: far more than a release holds. */
const MAX_COMMITS = 5000;

interface LogCommit {
  sha: string;
  merge: boolean;
  message: string;
}

const q = encodeURIComponent;
const short = (sha: string) => sha.slice(0, 7);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const subject = (message: string) => message.split("\n", 1)[0]!.trim();
const label = (item: { key: string | null; id: string }) => item.key ?? item.id;

export async function shipped(port: number, cwd: string, options: ShippedOptions, git: Runner = run): Promise<ShippedResult> {
  // Loaded here, so commands that never read commit messages do not parse the core.
  const { mentionsIn, saysNoItem } = await import("@slate/core");
  const inRepo = (args: string[]) => git("git", ["-C", cwd, ...args]);
  const commitOf = async (ref: string) => {
    const found = await inRepo(["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
    return found.code === 0 ? found.stdout.trim() : null;
  };

  if ((await inRepo(["rev-parse", "--git-dir"])).code !== 0) {
    if (options.check) return { lines: [], code: 0 };
    throw new Error(`${cwd} is not in a git repository`);
  }
  const pattern = (await inRepo(["config", "--get", RELEASE_TAGS_KEY])).stdout.trim();
  const describe = (at: string) => inRepo(["describe", "--tags", "--abbrev=0", ...(pattern ? ["--match", pattern] : []), at]);
  let ref = options.ref;
  if (ref === undefined) {
    const newest = await describe("HEAD");
    if (newest.code !== 0) {
      if (options.check) return { lines: [], code: 0 };
      throw new Error("no tag is reachable from HEAD; name what shipped: slate shipped <ref>");
    }
    ref = newest.stdout.trim();
  }
  const sha = await commitOf(ref);
  if (!sha) throw new Error(`${ref} is not a commit in ${cwd}`);

  let since = options.since;
  let from: string | null = null;
  if (since !== undefined) {
    from = await commitOf(since);
    if (!from) throw new Error(`${since} is not a commit in ${cwd}`);
  } else {
    const before = await describe(`${sha}^`);
    if (before.code === 0) {
      since = before.stdout.trim();
      from = await commitOf(since);
    }
  }

  // Outside every workspace the server answers with an error; inside one, with no project.
  const ctx = await api<Context>(port, "GET", `/context?cwd=${q(cwd)}`).catch((err: unknown) => {
    if (err instanceof ApiError && err.status < 500) return null;
    throw err;
  });
  if (!ctx?.project) {
    if (options.check) return { lines: [], code: 0 };
    throw new Error(`${cwd} is not inside a registered project`);
  }
  const project = await api<ProjectDetail>(port, "GET", `/projects/${q(ctx.project.id)}`);
  const done = project.statuses.find((s) => s.kind === "done");
  if (!done) throw new Error(`${project.name} has no done column`);

  const log = await inRepo(["log", `--max-count=${MAX_COMMITS}`, "--format=%H%x1f%P%x1f%B%x1e", from ? `${from}..${sha}` : sha]);
  if (log.code !== 0) throw new Error(`git log failed: ${(log.stderr || log.stdout).trim().split("\n")[0]}`);
  const commits: LogCommit[] = log.stdout
    .split("\x1e")
    .map((record) => record.replace(/^\n+/, "").split("\x1f"))
    .filter((fields) => fields.length === 3 && fields[0])
    .map(([hash, parents, message]) => ({ sha: hash!, merge: parents!.trim().includes(" "), message: message! }));

  const board = await api<Board>(port, "GET", `/projects/${q(project.id)}/board?includeDone=true`);
  const items = new Map<string, ItemSummary>();
  for (const column of board.columns) {
    for (const item of column.items) {
      items.set(item.id, item);
      if (item.key) items.set(item.key, item);
    }
  }
  const wanted = new Set(items.keys());

  // Newest first, as git logs them: the first commit that finishes an item is its newest.
  const finishing = new Map<string, { item: ItemSummary; sha: string }>();
  const partOnly = new Map<string, ItemSummary>();
  const unnamed: LogCommit[] = [];
  for (const commit of commits) {
    if (UNDOING.test(commit.message)) continue;
    const mentions = mentionsIn(commit.message, wanted);
    if (mentions.size === 0) {
      if (!commit.merge && !saysNoItem(commit.message)) unnamed.push(commit);
      continue;
    }
    // By item: a commit can name one by id and by key, and one plain mention finishes it.
    const plain = new Map<string, boolean>();
    for (const [token, { partial }] of mentions) {
      const id = items.get(token)!.id;
      plain.set(id, (plain.get(id) ?? false) || !partial);
    }
    for (const [id, finishes] of plain) {
      const item = items.get(id)!;
      if (finishes && !finishing.has(id)) finishing.set(id, { item, sha: commit.sha });
      else if (!finishes) partOnly.set(id, item);
    }
  }
  for (const id of finishing.keys()) partOnly.delete(id);

  const kind = (item: ItemSummary) => project.statuses.find((s) => s.key === item.status)?.kind;
  const column = (item: ItemSummary) => project.statuses.find((s) => s.key === item.status)?.label ?? item.status;
  const pending = [...finishing.values()].filter(({ item }) => kind(item) !== "done");
  const already = finishing.size - pending.length;
  const range = `${ref} (${plural(commits.length, "commit")}${since ? ` since ${since}` : ""})`;

  if (options.check) {
    if (pending.length === 0) return { lines: [`${range} in ${project.name}: nothing left to move to ${done.label}`], code: 0 };
    return {
      lines: [
        `${ref} names ${plural(pending.length, "item")} of ${project.name} not in ${done.label}:`,
        ...pending.map(({ item }) => `  ${label(item).padEnd(9)} ${item.title}  [${column(item)}]`),
        `when ${ref} is out: slate shipped ${ref}`,
      ],
      code: SHIPPED_PENDING,
    };
  }

  const lines = [`${range} in ${project.name}`];
  let moved = 0;
  let failed = 0;
  for (const { item, sha: commit } of pending) {
    if (options.dryRun) {
      lines.push(`  would move  ${label(item).padEnd(9)} ${item.title} (${short(commit)})`);
      continue;
    }
    try {
      await api(port, "POST", `/items/${q(item.id)}/move`, { status: done.key, commit, expectedRevision: item.revision });
      moved += 1;
      lines.push(`  done        ${label(item).padEnd(9)} ${item.title} (${short(commit)})`);
    } catch (err) {
      failed += 1;
      lines.push(`  failed      ${label(item).padEnd(9)} ${item.title}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  for (const item of partOnly.values()) {
    if (kind(item) !== "done") lines.push(`  part        ${label(item).padEnd(9)} ${item.title}  [${column(item)}]`);
  }
  for (const commit of unnamed) lines.push(`  no item     ${short(commit.sha)}   ${subject(commit.message)}`);
  const counts = [
    options.dryRun ? `${pending.length} to move to ${done.label}` : `${moved} moved to ${done.label}`,
    `${already} already there`,
    ...(failed ? [`${failed} failed`] : []),
    ...(unnamed.length ? [`${plural(unnamed.length, "commit")} ${unnamed.length === 1 ? "names" : "name"} no item`] : []),
  ];
  lines.push(counts.join(", "));
  return { lines, code: failed ? 1 : 0 };
}
