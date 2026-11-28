import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Runner, run } from "./run.js";

/**
 * `slate hooks install`: a git `commit-msg` hook that adds a `slate: SLT-42` trailer when the branch is
 * `slate/SLT-42-…` (made by `slate start`). It reads the key from the branch name, so it needs no
 * server. commit-msg rather than prepare-commit-msg: it runs after the message is written, so an empty
 * message still aborts the commit instead of committing a lone trailer.
 */
export const HOOK = "commit-msg";
export const MARKER = "# slate commit-msg hook";
/** An existing hook we found in place is kept under this name and run first. */
const CHAINED = `${HOOK}.slate-chained`;

export const HOOK_SCRIPT = `#!/bin/sh
${MARKER} (slate hooks install; remove with slate hooks uninstall).
# On a slate/<KEY>-... branch, adds "slate: <KEY>" to the message unless it already names <KEY>.
chained="$(dirname "$0")/${CHAINED}"
if [ -x "$chained" ]; then "$chained" "$@" || exit $?; fi
msg="$1"
# Merges keep their message.
[ -f "$(git rev-parse --git-path MERGE_HEAD)" ] && exit 0
branch=$(git symbolic-ref --short -q HEAD) || exit 0
key=$(printf '%s\\n' "$branch" | sed -n 's#^slate/\\([A-Za-z][A-Za-z]*-[0-9][0-9]*\\).*$#\\1#p' | tr '[:lower:]' '[:upper:]')
[ -n "$key" ] || exit 0
# Nothing written (git aborts empty messages) or the key is already there: leave it alone.
body=$(grep -v '^#' "$msg" | tr -d '[:space:]')
[ -n "$body" ] || exit 0
grep -v '^#' "$msg" | grep -qiE "(^|[^A-Za-z0-9_-])$key([^A-Za-z0-9_-]|$)" && exit 0
git interpret-trailers --in-place --trailer "slate: $key" "$msg"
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

/** Installs the hook, keeping an existing one as the chained hook. Running it again only refreshes the script. */
export async function installHook(cwd: string, git: Runner = run): Promise<string[]> {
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
  return lines;
}

/** Removes slate's hook and puts a chained one back. */
export async function uninstallHook(cwd: string, git: Runner = run): Promise<string[]> {
  const dir = await hooksDir(cwd, git);
  const file = path.join(dir, HOOK);
  if (!isOurs(file)) return [`no slate ${HOOK} hook in ${dir}`];
  rmSync(file);
  const chained = path.join(dir, CHAINED);
  if (existsSync(chained)) {
    renameSync(chained, file);
    return [`removed slate's hook; restored the previous ${HOOK} hook`];
  }
  return [`removed ${file}`];
}
