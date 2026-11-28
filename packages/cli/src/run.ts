import { spawn } from "node:child_process";

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs a program without a shell. `inherit` streams its output to ours (stdout/stderr are then empty). */
export type Runner = (cmd: string, args: string[], options?: { inherit?: boolean }) => Promise<RunResult>;

export const run: Runner = (cmd, args, options = {}) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: options.inherit ? ["ignore", "inherit", "inherit"] : ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr?.on("data", (d: Buffer) => (stderr += d.toString()));
    child.once("error", (err) => resolve({ code: 127, stdout, stderr: err.message }));
    child.once("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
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
