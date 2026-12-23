import { spawn } from "node:child_process";

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  /** Streams its output to ours (stdout/stderr are then empty). */
  inherit?: boolean;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Stops it, and what it started, after this many milliseconds. */
  timeout?: number;
  /** Stops it, and what it started, when aborted. */
  signal?: AbortSignal;
}

/** How long a program told to stop has before it is killed. */
const GRACE_MS = 2_000;

/** Runs a program without a shell. */
export type Runner = (cmd: string, args: string[], options?: RunOptions) => Promise<RunResult>;

export const run: Runner = (cmd, args, options = {}) =>
  new Promise((resolve) => {
    const { inherit, timeout, signal, ...rest } = options;
    if (signal?.aborted) return resolve({ code: 1, stdout: "", stderr: "stopped" });
    // One that can be stopped leads a process group of its own, so that what it started is stopped with it.
    const group = timeout !== undefined || signal !== undefined;
    const child = spawn(cmd, args, { ...rest, detached: group, stdio: inherit ? ["ignore", "inherit", "inherit"] : ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr?.on("data", (d: Buffer) => (stderr += d.toString()));
    let stopped = "";
    let killer: NodeJS.Timeout | undefined;
    const kill = (sig: NodeJS.Signals) => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, sig);
      } catch {
        // all of it is gone
      }
    };
    const stop = (why: string) => {
      if (stopped) return;
      stopped = why;
      kill("SIGTERM");
      killer = setTimeout(() => {
        kill("SIGKILL");
        // A process that left the group can still hold these, and "close" waits for them.
        child.stdout?.destroy();
        child.stderr?.destroy();
      }, GRACE_MS);
    };
    const onAbort = () => stop("stopped");
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = timeout === undefined ? undefined : setTimeout(() => stop(`timed out after ${timeout / 1000} seconds`), timeout);
    const finish = (result: RunResult) => {
      clearTimeout(timer);
      clearTimeout(killer);
      signal?.removeEventListener("abort", onAbort);
      resolve(result);
    };
    child.once("error", (err) => finish({ code: 127, stdout, stderr: err.message }));
    child.once("close", (code, by) => {
      // Its leader can go before the rest of the group.
      if (stopped) kill("SIGKILL");
      if (stopped) finish({ code: 1, stdout, stderr: [stopped, stderr].filter(Boolean).join("\n") });
      else finish({ code: code ?? 1, stdout, stderr: stderr || (by ? `stopped by ${by}` : "") });
    });
  });

/** Runs and throws a one-line error naming the command when it exits non-zero. */
export async function mustRun(runner: Runner, cmd: string, args: string[]): Promise<RunResult> {
  const result = await runner(cmd, args);
  if (result.code !== 0) {
    // The line that says what failed, not progress before it ("Created symlink …" from systemctl enable --now).
    const lines = (result.stderr || result.stdout).trim().split("\n");
    const reason = lines.find((line) => /fail|error|denied|cannot|not found/i.test(line)) ?? lines[0] ?? `exit code ${result.code}`;
    throw new Error(`${[cmd, ...args].join(" ")} failed: ${reason}`);
  }
  return result;
}
