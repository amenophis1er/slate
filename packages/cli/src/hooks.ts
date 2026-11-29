import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Runner, run } from "./run.js";

/**
 * `slate hooks install`: a git `commit-msg` hook that adds a `slate: SLT-42` trailer when the branch is
 * `slate/SLT-42-…` (made by `slate start`). It reads the key from the branch name, so it needs no
 * server. commit-msg rather than prepare-commit-msg: it runs after the message is written, so an empty
 * message still aborts the commit instead of committing a lone trailer.
 *
 * Two policies of the repository, kept in its git config so every worktree shares them:
 * `slate.requireItem` (`--require`) makes the hook refuse a commit whose message names no item of the project
 * (`slate hooks check`, below); `slate.shippedCheck` (`--shipped-check`) is read by the Claude Code
 * plugin's Stop hook, which then says when the newest tag names items that are not done.
 */
export const HOOK = "commit-msg";
export const MARKER = "# slate commit-msg hook";
/** An existing hook we found in place is kept under this name and run first. */
const CHAINED = `${HOOK}.slate-chained`;

export const REQUIRE_KEY = "slate.requireItem";
export const SHIPPED_CHECK_KEY = "slate.shippedCheck";
/** `slate hooks check`'s exit when it refuses a message: its own code, so a slate that fails (exit 1) never blocks a commit. */
export const HOOK_REFUSED = 4;

export const HOOK_SCRIPT = `#!/bin/sh
${MARKER} (slate hooks install; remove with slate hooks uninstall).
# On a slate/<KEY>-... branch, adds "slate: <KEY>" to the message unless it already names <KEY>.
# With ${REQUIRE_KEY} on (slate hooks install --require), refuses a message that names no item.
chained="$(dirname "$0")/${CHAINED}"
if [ -x "$chained" ]; then "$chained" "$@" || exit $?; fi
msg="$1"
# Merges keep their message.
[ -f "$(git rev-parse --git-path MERGE_HEAD)" ] && exit 0
# The message as git keeps it: without comment lines (core.commentChar; "auto" cannot be told, so "#"),
# and without everything from the scissors line of commit -v on. slate hooks check reads it the same way.
cc=$(git config --get core.commentChar 2>/dev/null) || cc=
case "$cc" in ""|auto) cc="#" ;; esac
text() {
  SLATE_CC="$cc" awk 'BEGIN { c = ENVIRON["SLATE_CC"] } index($0, c) == 1 { if (substr($0, length(c) + 1) ~ /^ -+ >8 -+$/) exit; next } { print }' "$msg"
}
# Nothing written (git aborts empty messages): leave it alone.
body=$(text | tr -d '[:space:]')
[ -n "$body" ] || exit 0
branch=$(git symbolic-ref --short -q HEAD) || branch=
key=$(printf '%s\\n' "$branch" | sed -n 's#^slate/\\([A-Za-z][A-Za-z]*-[0-9][0-9]*\\).*$#\\1#p' | tr '[:lower:]' '[:upper:]')
# The key is already there: leave the message alone.
if [ -n "$key" ] && ! text | grep -qiE "(^|[^A-Za-z0-9_-])$key([^A-Za-z0-9_-]|$)"; then
  git interpret-trailers --in-place --trailer "slate: $key" "$msg"
fi
if [ "$(git config --bool --get ${REQUIRE_KEY} 2>/dev/null)" = "true" ]; then
  if command -v slate >/dev/null 2>&1; then
    # Only a refusal (exit ${HOOK_REFUSED}) stops the commit: an older slate or a failing one never does.
    SLATE_NO_START=1 slate hooks check "$msg"
    [ $? -eq ${HOOK_REFUSED} ] && exit 1
  else
    echo "slate: not on PATH, so the commit message was not checked" >&2
  fi
fi
exit 0
`;

/** The repository's hooks directory for `cwd` (honours core.hooksPath and worktrees). */
export async function hooksDir(cwd: string, git: Runner = run): Promise<string> {
  const result = await git("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-path", "hooks"]);
  if (result.code !== 0) throw new Error(`${cwd} is not in a git repository`);
  return result.stdout.trim();
}

const isOurs = (file: string) => existsSync(file) && readFileSync(file, "utf8").includes(MARKER);

export async function hookInstalled(cwd: string, git: Runner = run): Promise<boolean> {
  return isOurs(path.join(await hooksDir(cwd, git), HOOK));
}

export interface HookPolicy {
  /** The hook refuses a commit whose message names no item (`slate.requireItem`). */
  require: boolean;
  /** The Claude Code plugin's Stop hook checks the newest tag's items (`slate.shippedCheck`). */
  shippedCheck: boolean;
}

/** The repository's policies, read from its git config. */
export async function hookPolicy(cwd: string, git: Runner = run): Promise<HookPolicy> {
  const on = async (key: string) => (await git("git", ["-C", cwd, "config", "--bool", "--get", key])).stdout.trim() === "true";
  return { require: await on(REQUIRE_KEY), shippedCheck: await on(SHIPPED_CHECK_KEY) };
}

/**
 * Installs the hook, keeping an existing one as the chained hook. Running it again only refreshes the
 * script. A policy passed as true is turned on; one left out stays as it was (`uninstall` turns both off).
 */
export async function installHook(cwd: string, git: Runner = run, policy: Partial<HookPolicy> = {}): Promise<string[]> {
  const dir = await hooksDir(cwd, git);
  const file = path.join(dir, HOOK);
  const lines: string[] = [];
  if (existsSync(file) && !isOurs(file)) {
    if (existsSync(path.join(dir, CHAINED))) throw new Error(`${file} is not slate's and ${CHAINED} already exists; merge them by hand`);
    renameSync(file, path.join(dir, CHAINED));
    lines.push(`kept the existing ${HOOK} hook as ${CHAINED}; it runs first`);
  }
  const fresh = !isOurs(file);
  writeFileSync(file, HOOK_SCRIPT);
  chmodSync(file, 0o755);
  lines.unshift(fresh ? `installed ${file}` : `updated ${file}`);
  for (const [wanted, key, says] of [
    [policy.require, REQUIRE_KEY, "commits must name an item, or say `slate: none`"],
    [policy.shippedCheck, SHIPPED_CHECK_KEY, "the Claude Code plugin says when a tag names items that are not done"],
  ] as const) {
    if (!wanted) continue;
    const set = await git("git", ["-C", cwd, "config", "--local", key, "true"]);
    if (set.code !== 0) throw new Error(`git config ${key} failed: ${(set.stderr || set.stdout).trim().split("\n")[0]}`);
    lines.push(`${says} (${key})`);
  }
  return lines;
}

/** Removes slate's hook and puts a chained one back. */
export async function uninstallHook(cwd: string, git: Runner = run): Promise<string[]> {
  const dir = await hooksDir(cwd, git);
  const file = path.join(dir, HOOK);
  if (!isOurs(file)) return [`no slate ${HOOK} hook in ${dir}`];
  rmSync(file);
  for (const key of [REQUIRE_KEY, SHIPPED_CHECK_KEY]) await git("git", ["-C", cwd, "config", "--local", "--unset-all", key]);
  const chained = path.join(dir, CHAINED);
  if (existsSync(chained)) {
    renameSync(chained, file);
    return [`removed slate's hook; restored the previous ${HOOK} hook`];
  }
  return [`removed ${file}`];
}

/** What `slate hooks check` needs from the server; `health` false means no server answers. */
export interface CheckDeps {
  health: () => Promise<boolean>;
  /** The id of the cwd's project, or null when the cwd is in none. */
  project: () => Promise<string | null>;
  /** The id of the project the item with this key is in, or null when there is no such item. */
  projectOf: (key: string) => Promise<string | null>;
}

/**
 * The repository's comment string (`core.commentChar`): `#` when unset, and when `auto`, for which git
 * picks a character per message that a hook cannot know.
 */
export async function commentChar(cwd: string, git: Runner = run): Promise<string> {
  const set = (await git("git", ["-C", cwd, "config", "--get", "core.commentChar"])).stdout.replace(/\n$/, "");
  return set === "" || set === "auto" ? "#" : set;
}

/** A commit message as git keeps it: no comment lines, nothing from the scissors line of `commit -v` on. */
export function messageText(raw: string, comment = "#"): string {
  const escaped = comment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const cut = raw.search(new RegExp(`^${escaped} -+ >8 -+$`, "m"));
  return (cut === -1 ? raw : raw.slice(0, cut))
    .split("\n")
    .filter((line) => !line.startsWith(comment))
    .join("\n");
}

/** Messages git writes for commits that fold into or undo another one: they take that commit's item. */
const DERIVED = /^(fixup!|squash!|amend!|Revert "|Reapply ")/;

/**
 * `slate hooks check <file>`: whether a commit message names an item, for the hook under
 * `slate.requireItem`. It passes when the message names an item of the cwd's project (any key-shaped
 * token, `slate: SLT-42` or `SLT-42` in the text; any project's item when the cwd is in none), says
 * `slate: none`, or is a fixup, squash, amend or revert. Lines starting with `comment` are not read.
 * With no server running, or one that fails, the item cannot be looked up: a key-shaped token is then
 * enough, and a line says it was not checked, so a stopped board never blocks a commit.
 */
export async function checkMessage(raw: string, deps: CheckDeps, comment = "#"): Promise<{ ok: boolean; lines: string[] }> {
  const { keyTokens, saysNoItem } = await import("@slate/core");
  const message = messageText(raw, comment);
  if (!message.trim() || DERIVED.test(message.trimStart()) || saysNoItem(message)) return { ok: true, lines: [] };
  const keys = keyTokens(message);
  const how = 'add a line "slate: <KEY>" (slate ls lists the items), or "slate: none" when it belongs to none';
  if (keys.length === 0) return { ok: false, lines: [`slate: this commit names no item; ${how}`] };
  if (!(await deps.health())) return { ok: true, lines: [`slate: no server running, so ${keys.join(", ")} was not looked up`] };
  // Keys resolve across every project, so one of another project's items must not pass for this one's.
  const elsewhere: string[] = [];
  try {
    const here = await deps.project();
    for (const key of keys) {
      const owner = await deps.projectOf(key);
      if (owner !== null && (here === null || owner === here)) return { ok: true, lines: [] };
      if (owner !== null) elsewhere.push(key);
    }
  } catch (err) {
    // A server that answers badly is not the committer's problem either.
    return { ok: true, lines: [`slate: ${keys.join(", ")} was not looked up: ${err instanceof Error ? err.message : String(err)}`] };
  }
  if (elsewhere.length) return { ok: false, lines: [`slate: ${elsewhere.join(" and ")} ${elsewhere.length === 1 ? "is an item" : "are items"} of another project; ${how}`] };
  return { ok: false, lines: [`slate: no item is named ${keys.join(" or ")}; ${how}`] };
}
