// Tests may shell out to git to build fixtures; the product never does (SPEC section 10).
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Ada Tester",
  GIT_AUTHOR_EMAIL: "ada@example.invalid",
  GIT_COMMITTER_NAME: "Ada Tester",
  GIT_COMMITTER_EMAIL: "ada@example.invalid",
};

export function sh(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], {
    cwd,
    env: ENV,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function initRepo(dir: string): string {
  sh(dir, "init", "-q");
  return dir;
}

let tick = 0;
/** Commits a change with `message`, one second after the previous fixture commit, and returns the full sha. */
export function commit(dir: string, message: string): string {
  tick++;
  writeFileSync(path.join(dir, "file.txt"), `${tick}\n`);
  sh(dir, "add", "file.txt");
  const date = new Date(Date.UTC(2026, 0, 1, 0, 0, tick)).toISOString();
  execFileSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", "-m", message], {
    cwd: dir,
    env: { ...ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    stdio: "ignore",
  });
  return sh(dir, "rev-parse", "HEAD");
}

/** Commits `files` (path to content, null to delete) with `message`, like `commit`, and returns the full sha. */
export function commitFiles(dir: string, message: string, files: Record<string, string | null>): string {
  tick++;
  for (const [file, content] of Object.entries(files)) {
    const abs = path.join(dir, file);
    if (content === null) rmSync(abs, { force: true });
    else {
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, content);
    }
  }
  sh(dir, "add", "-A");
  const date = new Date(Date.UTC(2026, 0, 1, 0, 0, tick)).toISOString();
  execFileSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", message], {
    cwd: dir,
    env: { ...ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    stdio: "ignore",
  });
  return sh(dir, "rev-parse", "HEAD");
}
