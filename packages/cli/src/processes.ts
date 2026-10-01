export const STOP_TIMEOUT_MS = 5000;

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function waitForExit(pid: number, timeoutMs: number, alive: (pid: number) => boolean): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!alive(pid)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return !alive(pid);
}

/**
 * SIGTERM, wait up to `timeoutMs`, then SIGKILL. Returns how the process ended:
 * `gone` when it was not running, `terminated` on a clean exit, `killed` after SIGKILL.
 */
export async function stopPid(
  pid: number,
  options: { timeoutMs?: number; kill?: (pid: number, signal: NodeJS.Signals) => void; alive?: (pid: number) => boolean } = {},
): Promise<"gone" | "terminated" | "killed"> {
  const { timeoutMs = STOP_TIMEOUT_MS, kill = (p, s) => process.kill(p, s), alive = isAlive } = options;
  if (!alive(pid)) return "gone";
  try {
    kill(pid, "SIGTERM");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ESRCH") return "gone";
    throw err;
  }
  if (await waitForExit(pid, timeoutMs, alive)) return "terminated";
  try {
    kill(pid, "SIGKILL");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ESRCH") return "terminated";
    throw err;
  }
  if (await waitForExit(pid, 2000, alive)) return "killed";
  throw new Error(`process ${pid} did not exit after SIGKILL`);
}
