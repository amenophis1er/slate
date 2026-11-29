/**
 * Architecture views the server keeps current, the way `slate arch generate` makes them (facts.json, the views and flows):
 * - in the repository (`projects.arch_auto`, opt-in): its docs/architecture, when HEAD moves and once when the flag is
 *   turned on;
 * - in slate's cache (`~/.slate/arch/<project id>`), for a TypeScript or JavaScript project that keeps no views in its
 *   repository: from the first time the project is opened in the UI (or its Generate button) on, when HEAD moves.
 * A request (`services.architecture.request`, the Generate button) runs once now, wherever the views live.
 * The generator runs in a child process (`slate arch generate --root <project> [--out <cache>]`), never on the server's
 * event loop, one project at a time and with a timeout. It never commits and never writes components.json or components.md.
 */
import { spawn } from "node:child_process";
import { headCommit } from "@slate/core";
import type { ArchRunResult, Services } from "@slate/core";

/** Runs the generator on a project's root, writing into `out` in place of the root's docs/architecture when given. */
export type ArchRunner = (root: string, out?: string) => Promise<ArchRunResult>;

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
  return (root, out) =>
    new Promise((resolve) => {
      const child = spawn(argv[0]!, [...argv.slice(1), "generate", ...(out ? ["--out", out] : []), "--root", root], { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, SLATE_NO_START: "1" } });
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

/**
 * The trigger: a HEAD poll, a nudge on project.updated (the flag turned on), requests, and a queue run one project at a
 * time. Where a run writes is decided when it starts: the repository for arch_auto, else the cache.
 */
export function createArchAuto({ services, run, pollMs = ARCH_POLL_MS }: ArchAutoOptions): ArchAuto {
  const queue = new Set<string>();
  /** Queued by a request: they run even when the last run was for this HEAD. */
  const asked = new Set<string>();
  let running: Promise<void> | null = null;
  let checking: Promise<void> | null = null;
  let closed = false;
  const arch = services.architecture;

  const due = (id: string) => services.archAuto.due(id).catch(() => null);
  /** A cached copy is due when HEAD is not the one its last run was for. */
  const cacheDue = async (id: string) => {
    const head = await headCommit(services.projects.get(id).path).catch(() => null);
    return head && head !== arch.cacheRun(id)?.head ? head : null;
  };

  async function runOne(id: string): Promise<void> {
    const forced = asked.delete(id);
    try {
      const project = services.projects.get(id);
      if (closed) return;
      if (project.archAuto) {
        const head = (await due(id)) ?? (forced ? await headCommit(project.path).catch(() => null) : null);
        if (!head || closed) return;
        const since = services.archAuto.lastHead(id);
        const result = await run(project.path).catch((err: unknown): ArchRunResult => ({ state: "failed", reason: err instanceof Error ? err.message : String(err) }));
        if (closed) return;
        services.archAuto.record(id, head, result, since);
        // HEAD moved while it ran: once more for the new one.
        if (await due(id)) queue.add(id);
        return;
      }
      const { source } = arch.status(id);
      if (source === "repo") {
        // Views committed with the code, regenerated on request only: into the repository, as `slate arch generate` would.
        if (forced) await run(project.path).catch(() => null);
        return;
      }
      const head = (await cacheDue(id)) ?? (forced ? await headCommit(project.path).catch(() => null) : null);
      const dir = arch.cacheDir(id);
      if (!dir || closed) return;
      if (!head && !forced) return;
      const result = await run(project.path, dir).catch((err: unknown): ArchRunResult => ({ state: "failed", reason: err instanceof Error ? err.message : String(err) }));
      if (closed) return;
      arch.recordCache(id, { head: head ?? "", state: result.state, reason: result.reason });
      if (await cacheDue(id)) queue.add(id);
    } catch {
      // the project was deleted meanwhile
    } finally {
      if (!queue.has(id)) arch.finished(id);
    }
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
        for (const id of arch.cached()) if (!queue.has(id) && (await cacheDue(id))) queue.add(id);
      } finally {
        checking = null;
      }
      kick();
    })();
    checking = current;
    return current;
  }

  arch.onRequest((id) => {
    if (closed) return;
    asked.add(id);
    queue.add(id);
    kick();
  });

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
      arch.onRequest(null);
      for (const id of queue) arch.finished(id);
      queue.clear();
    },
  };
}
