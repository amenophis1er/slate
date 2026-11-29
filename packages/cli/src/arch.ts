// `slate arch`: the architecture extractor of @slate/arch, bundled. It works on any TypeScript or JavaScript repository:
// the config is the repository's .slate/arch.json, laid over one derived from its layout. Local only: no server involved.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { CONFIG_FILE, type Output, run } from "@slate/arch";
import type { ArchAction } from "./args.js";

function gitTop(cwd: string): string | undefined {
  try {
    return execFileSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** A directory that is the root of a JavaScript workspace: an arch config, a pnpm workspace, or package.json workspaces. */
function isWorkspaceRoot(dir: string): boolean {
  if (existsSync(path.join(dir, CONFIG_FILE)) || existsSync(path.join(dir, "pnpm-workspace.yaml"))) return true;
  try {
    return "workspaces" in (JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as object);
  } catch {
    return false;
  }
}

/**
 * The repository `slate arch` works on: --root; else, from `cwd` up to the git work tree's top, the nearest directory with
 * .slate/arch.json, pnpm-workspace.yaml or package.json workspaces; else the git top; else `cwd`.
 */
export function archRoot(cwd: string, root?: string): string {
  if (root) return root;
  const top = gitTop(cwd);
  if (!top) return cwd;
  for (let dir = realpathSync(path.resolve(cwd)); ; dir = path.dirname(dir)) {
    if (isWorkspaceRoot(dir)) return dir;
    if (path.relative(top, dir) === "" || path.dirname(dir) === dir || path.relative(top, dir).startsWith("..")) return top;
  }
}

export interface ArchArgs {
  action: ArchAction;
  root?: string;
  file?: string;
  write: boolean;
  out?: string;
}

export function archCommand(cmd: ArchArgs, cwd = process.cwd(), out?: Output): number {
  const argv = [cmd.action, ...(cmd.file ? [cmd.file] : []), ...(cmd.write ? ["--write"] : []), ...(cmd.out ? ["--out", cmd.out] : []), "--root", archRoot(cwd, cmd.root)];
  return run(argv, undefined, out, cwd);
}
