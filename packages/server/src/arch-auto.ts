/**
 * Opt-in architecture views (`projects.arch_auto`): when an opted-in project's HEAD moves, and once when the flag is turned
 * on, the server regenerates its docs/architecture (facts.json, the views and the flows) the way `slate arch generate` does.
 * The generator runs in a child process (`slate arch generate --root <project>`), never on the server's event loop, one
 * project at a time and with a timeout. It never commits and never writes components.json or components.md.
 */
import { spawn } from "node:child_process";
import type { ArchRunResult, Services } from "@slate/core";

/** Runs the generator on a project's root. */
export type ArchRunner = (root: string) => Promise<ArchRunResult>;

/** How often opted-in projects' HEADs are read (two small files each, no git process). */
export const ARCH_POLL_MS = 10_000;
/** How long a project.updated waits before its HEAD is read (several updates, one read). */
export const ARCH_EVENT_DEBOUNCE_MS = 300;
/** A generation taking longer than this is killed and recorded as failed. */
export const ARCH_TIMEOUT_MS = 120_000;
/** Output kept from the generator, per stream. */
const MAX_OUTPUT = 64 * 1024;

/** The line the arch package prints when TypeScript 7 cannot be loaded (ts.ts: `TypeScriptMissing`). */
const TS_MISSING = /needs TypeScript 7/;

/**
 * Reads what `arch generate` printed: written files mean it generated (stderr then holds what `check` still reports, kept as
 * the reason); the TypeScript 7 message means skipped; anything else failed, with its last line as the reason.
 */
export function archOutcome(code: number | null, stdout: string, stderr: string, timedOut = false, timeoutMs = ARCH_TIMEOUT_MS): ArchRunResult {
  const errors = stderr.split("\n").map((l) => l.trim()).filter(Boolean);
  if (timedOut) return { state: "failed", reason: `timed out after ${timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)}s` : `${timeoutMs}ms`}` };
  const missing = errors.find((l) => TS_MISSING.test(l));
  if (missing) return { state: "skipped", reason: missing };
  if (/^wrote /m.test(stdout)) {
    const problems = errors.filter((l) => !l.startsWith("unresolved import "));
    return { state: "generated", reason: code === 0 || !problems.length ? null : problems.at(-1)! };
  }
  return { state: "failed", reason: errors.at(-1) ?? `exited with code ${code}` };
}

/**
 * A runner that spawns `<argv> generate --root <root>`: argv is the command up to `arch` (for the published CLI,
 * `[node, ...execArgv, bin.js, "arch"]`).
 */
export function cliArchRunner(argv: string[], timeoutMs = ARCH_TIMEOUT_MS): ArchRunner {
  return (root) =>
    new Promise((resolve) => {
      const child = spawn(argv[0]!, [...argv.slice(1), "generate", "--root", root], { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, SLATE_NO_START: "1" } });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      child.stdout.on("data", (d: Buffer) => (stdout = (stdout + d.toString("utf8")).slice(-MAX_OUTPUT)));
      child.stderr.on("data", (d: Buffer) => (stderr = (stderr + d.toString("utf8")).slice(-MAX_OUTPUT)));
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);
      timer.unref();
      child.once("error", (err) => {
        clearTimeout(timer);
        resolve({ state: "failed", reason: `could not run the generator: ${err.message}` });
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        resolve(archOutcome(code, stdout, stderr, timedOut, timeoutMs));
      });
    });
}

export interface ArchAutoOptions {
  services: Services;
  run: ArchRunner;
  pollMs?: number;
}

export interface ArchAuto {
  /** Reads every opted-in project's HEAD and queues the ones whose last run was for another. */
  check(): Promise<void>;
  /** Resolves when nothing is queued or running (tests). */
  idle(): Promise<void>;
  close(): void;
}

/** The trigger: a HEAD poll, a nudge on project.updated (the flag turned on), and a queue run one project at a time. */
export function createArchAuto({ services, run, pollMs = ARCH_POLL_MS }: ArchAutoOptions): ArchAuto {
  const queue = new Set<string>();
  let running: Promise<void> | null = null;
  let checking: Promise<void> | null = null;
  let closed = false;

  const due = (id: string) => services.archAuto.due(id).catch(() => null);

  async function runOne(id: string): Promise<void> {
    const head = await due(id);
    if (!head || closed) return;
    const since = services.archAuto.lastHead(id);
    const root = services.projects.get(id).path;
    const result = await run(root).catch((err: unknown): ArchRunResult => ({ state: "failed", reason: err instanceof Error ? err.message : String(err) }));
    if (closed) return;
    try {
      services.archAuto.record(id, head, result, since);
    } catch {
      return; // the project was deleted meanwhile
    }
    // HEAD moved while it ran: once more for the new one.
    if (await due(id)) queue.add(id);
  }

  function kick(): void {
    if (running || closed) return;
    const id = queue.values().next().value;
    if (id === undefined) return;
    queue.delete(id);
    running = runOne(id)
      .catch(() => {})
      .finally(() => {
        running = null;
        kick();
      });
  }

  function check(): Promise<void> {
    if (checking) return checking;
    const current = (async () => {
      await null; // so `checking` is set before this can clear it
      try {
        for (const id of services.archAuto.enabled()) if (!queue.has(id) && (await due(id))) queue.add(id);
      } finally {
        checking = null;
      }
      kick();
    })();
    checking = current;
    return current;
  }

  let nudge: NodeJS.Timeout | null = null;
  const unsubscribe = services.events.subscribe((e) => {
    if (e.type !== "project.updated" && e.type !== "project.created") return;
    if (nudge) clearTimeout(nudge);
    nudge = setTimeout(() => {
      nudge = null;
      if (!closed) void check();
    }, ARCH_EVENT_DEBOUNCE_MS);
    nudge.unref();
  });
  const timer = setInterval(() => void check(), pollMs);
  timer.unref();
  void check();

  return {
    check,
    async idle() {
      for (;;) {
        await checking;
        await running;
        await new Promise((r) => setImmediate(r));
        if (!running && !checking && (closed || queue.size === 0)) return;
        if (!running) kick();
      }
    },
    close() {
      closed = true;
      clearInterval(timer);
      if (nudge) clearTimeout(nudge);
      unsubscribe();
      queue.clear();
    },
  };
}
