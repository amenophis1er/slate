import { existsSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { AGENTS, type Agent, type Found, type Machine, ask, mcpServersLines, needsHand, program, quote, said, which } from "./agents.js";
import { BIN } from "./daemon.js";
import { backUp, checkWritable, readText, replaceFile } from "./json-edit.js";
import { health } from "./local.js";
import { run } from "./run.js";

export interface ConnectOptions {
  list: boolean;
  yes: boolean;
  dryRun: boolean;
  /** The port asked for, with --port or SLATE_PORT. */
  port?: number;
}

export interface ConnectDeps extends Machine {
  platform: NodeJS.Platform;
  /** This build's bin.js. */
  bin: string;
  /** Asks a yes or no question; null when there is no terminal to ask on. */
  confirm: ((question: string) => Promise<boolean>) | null;
  out(line: string): void;
}

export function realConnectDeps(usualPort: number, servicePort?: number, running = false): ConnectDeps {
  return {
    env: process.env,
    home: homedir(),
    run,
    usualPort,
    running,
    ...(servicePort === undefined ? {} : { servicePort }),
    // `ok` alone is what many servers say.
    isSlate: async (port) => typeof (await health(port, 500))?.schemaVersion === "number",
    platform: process.platform,
    bin: BIN,
    confirm: process.stdin.isTTY && process.stdout.isTTY ? confirm : null,
    out: (line) => console.log(line),
  };
}

async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    // Ctrl-C and Ctrl-D close the prompt without an answer, which is a no, and leave the cursor behind the question.
    const answer = await Promise.race([rl.question(question), new Promise<null>((resolve) => rl.once("close", () => resolve(null)))]);
    if (answer === null) process.stdout.write("\n");
    return answer !== null && /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/** Where npx, pnpm dlx and bunx unpack a package: gone when their cache is cleaned. */
const TEMPORARY = /[\\/](_npx|dlx|bunx-[^\\/]*)[\\/]/;

/**
 * The words that start slate later, from an agent: `slate` when an install on PATH is slate, npx when that is how it
 * runs now, else this very build.
 */
async function slateCommand(deps: ConnectDeps): Promise<string[]> {
  const onPath = which(deps.env, "slate");
  if (onPath) {
    // Another program can have the name.
    const help = await ask(deps, onPath, ["help"]);
    if (/^slate \d/.test(help.stdout) && help.stdout.includes("slate mcp")) return ["slate"];
  }
  if (TEMPORARY.test(deps.bin)) {
    if (!which(deps.env, "npx")) throw new Error("slate runs from a temporary folder and npx is not on your PATH; install it first: npm i -g slateboard");
    return ["npx", "-y", "slateboard"];
  }
  // A package manager's link to node outlives an upgrade; the versioned path behind it does not.
  const node = which(deps.env, "node");
  return [node && realpathSync(node) === realpathSync(process.execPath) ? node : process.execPath, deps.bin];
}

type Step =
  | { kind: "none" }
  | { kind: "connected"; found: Extract<Found, { state: "connected" }> }
  /** Left as it is, and why; `add` is what to put in the file by hand. */
  | { kind: "left"; why: string[]; add: boolean; ok?: true }
  | { kind: "add"; bin?: string; args?: string[]; notes?: string[] };

interface Row {
  agent: Agent;
  file: string;
  step: Step;
}

async function plan(agent: Agent, deps: ConnectDeps, command: string[], port: number | undefined): Promise<Row> {
  const bin = await program(agent, deps);
  const files = agent.files(deps);
  const file = files.find((f) => existsSync(f)) ?? (bin && (await agent.newFile?.(deps, bin))) ?? files[0]!;
  const row = (step: Step): Row => ({ agent, file, step });
  if (!bin && !existsSync(agent.folder(deps)) && !existsSync(file)) return row({ kind: "none" });

  const found = await agent.find(deps, { command, ...(port === undefined ? {} : { port }) }, bin);
  if (found.state === "connected") return row({ kind: "connected", found });
  if (found.state === "other") {
    const why = found.others.map(({ name, runs, port: at }) => (at === undefined ? `it already has a server named ${name}, which runs: ${runs}` : `it has slate on port ${at}, not ${port}, as ${name}, which runs: ${runs}`));
    const again = `slate connect${port === undefined ? "" : ` --port ${port}`}`;
    return row({ kind: "left", why: [...why, "left as it is; to replace it:", ...found.others.map(({ name }) => `  ${agent.remove(name)}`), `  ${again}`], add: false });
  }
  if (found.state === "unreadable") return row({ kind: "left", why: [found.why], add: true });
  if (found.state === "kept") return row({ kind: "left", why: found.why, add: false, ...(found.ok ? { ok: true } : {}) });
  if (!agent.edit && !bin) return row({ kind: "left", why: [`${agent.folder(deps)} is there, but ${which(deps.env, agent.bins[0]!) ? `the ${agent.bins[0]} on your PATH is another program, or too old for MCP servers` : `${agent.bins[0]} is not on your PATH`}`], add: true, ok: true });
  try {
    checkWritable(file);
    agent.edit?.(readText(file) ?? "", command);
  } catch (err) {
    return row({ kind: "left", why: [`cannot change ${file}: ${message(err)}`], add: true });
  }
  const notes = found.notes ? { notes: found.notes } : {};
  if (!bin || agent.edit) return row({ kind: "add", ...notes });
  const beyond = needsHand(agent, file);
  if (beyond) return row({ kind: "left", why: [`${file} ${beyond}, which ${agent.bins[0]} mcp add does not keep`], add: true });
  return row({ kind: "add", bin, ...notes, args: (await agent.add(command, deps, bin))! });
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Adds slate to one agent, and returns what to say about it. Throws when it is not connected afterwards. */
async function apply({ agent, step }: Row & { step: { kind: "add" } }, deps: ConnectDeps, command: string[], port: number | undefined): Promise<string[]> {
  const want = { command, ...(port === undefined ? {} : { port }) };
  // The question may have waited a while; an entry made since then is not ours to replace.
  const now = await agent.find(deps, want, step.bin);
  if (deps.signal?.aborted) throw new Error("stopped");
  if (now.state === "connected") return ["connected already"];
  if (now.state !== "absent") throw new Error("its configuration changed in the meantime; run slate connect again");

  if (agent.edit) {
    const file = agent.files(deps)[0]!;
    const before = readText(file);
    const text = agent.edit(before ?? "", command);
    const copy = before === null ? null : backUp(file);
    try {
      replaceFile(file, text);
    } catch (err) {
      if (copy) rmSync(copy, { force: true });
      throw err;
    }
    return ["connected", ...(copy ? [`the file as it was: ${copy}`] : [])];
  }

  const copies = agent.files(deps).flatMap((file) => {
    const before = readText(file);
    return before === null ? [] : [{ file, before, copy: backUp(file) }];
  });
  const result = await ask(deps, step.bin!, step.args!);
  const kept = copies.filter(({ file, before, copy }) => {
    if (readText(file) !== before) return true;
    rmSync(copy, { force: true });
    return false;
  });
  const backups = kept.map(({ copy }) => `the file as it was: ${copy}`);
  if (deps.signal?.aborted) throw new Error(["stopped", ...backups].join("; "));
  const after = await agent.find(deps, want, step.bin);
  if (after.state === "connected") return ["connected", ...backups];
  throw new Error([result.code === 0 ? `${agent.bins[0]} said it was done, but slate is not in its configuration` : said(result), ...backups].join("; "));
}

/**
 * Does `work`, which Ctrl-C stops through its signal: the agents' programs run in groups of their own, which the
 * terminal does not reach, and the copy of a file one had not changed goes away with it.
 */
async function stoppable<T>(work: (signal: AbortSignal) => Promise<T>): Promise<{ stopped: boolean; value: T }> {
  const stop = new AbortController();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const;
  const onSignal = () => stop.abort();
  for (const s of signals) process.on(s, onSignal);
  try {
    const value = await work(stop.signal);
    return { stopped: stop.signal.aborted, value };
  } finally {
    for (const s of signals) process.off(s, onSignal);
  }
}

/** `slate connect`: `slate mcp` registered with the coding agents on this machine. */
export async function connect(deps: ConnectDeps, options: ConnectOptions): Promise<number> {
  const { out } = deps;
  if (deps.platform === "win32") throw new Error("slate connect works on macOS and Linux; here, use the agent's own command, such as: claude mcp add --scope user slate -- slate mcp");
  const { port } = options;
  const planned = await stoppable(async (signal) => {
    const words = await slateCommand({ ...deps, signal });
    // One word, --port=N: opencode 1 writes a bare number as a number, which its configuration does not allow.
    const command = [...words, "mcp", ...(port === undefined ? [] : [`--port=${port}`])];
    return { words, command, rows: await Promise.all(AGENTS.map((agent) => plan(agent, { ...deps, signal }, command, port))) };
  });
  if (planned.stopped) return 130;
  const { words, command, rows } = planned.value;

  const width = Math.max(...AGENTS.map((a) => a.name.length)) + 2;
  const say = (name: string, lines: string[]) => lines.forEach((line, i) => out(`  ${(i === 0 ? name : "").padEnd(width)}${line}`));
  const byHand = ({ agent, file }: Row) => [`to add it by hand, in ${file}:`, ...agent.lines(command).map((l) => `  ${l}`)];

  for (const row of rows) {
    const { agent, step, file } = row;
    if (step.kind === "connected") say(agent.name, [`${step.found.off ? "connected, but turned off there" : "connected"}: ${step.found.how}`, ...(step.found.notes ?? [])]);
    else if (step.kind === "left") say(agent.name, [`not connected: ${step.why[0]}`, ...step.why.slice(1), ...(step.add ? byHand(row) : [])]);
    else if (options.list) say(agent.name, [step.kind === "none" ? "not found" : "not connected"]);
    else if (step.kind === "add") {
      const change = existsSync(file) ? "changes" : "creates";
      if (step.args) say(agent.name, [`will run: ${quote([agent.bins[0]!, ...step.args])}`, `which ${change} ${file}`, ...(step.notes ?? [])]);
      else say(agent.name, [`will add to ${file}${existsSync(file) ? "" : " (a new file)"}:`, ...agent.lines(command).map((l) => `  ${l}`)]);
    }
  }
  const missing = rows.filter((r) => r.step.kind === "none").map((r) => r.agent.name);
  if (missing.length === rows.length && !options.list) {
    out(`no coding agent found; slate connect knows ${missing.join(", ")}`);
    out(`any other MCP client takes this in its configuration: ${mcpServersLines(command)[0]}`);
    return 1;
  }
  if (missing.length && !options.list) out(`  not found: ${missing.join(", ")}`);
  if (words[0] !== "slate" && rows.some((r) => r.step.kind === "connected" && /^the Slate plugin$|^slate /.test(r.step.found.how))) {
    out("slate is not on your PATH, and an agent above needs it there: npm i -g slateboard");
  }

  const left = rows.some((r) => r.step.kind === "left" && !r.step.ok);
  if (options.list) return 0;
  const todo = rows.filter((r): r is Row & { step: { kind: "add" } } => r.step.kind === "add");
  if (todo.length === 0) {
    out("nothing to change");
    return left ? 1 : 0;
  }
  if (words[0] === "npx") out("slate runs through npx here, so it starts slowly in each agent; npm i -g slateboard first makes that quicker");
  if (deps.env.SLATE_HOME) out("SLATE_HOME is set here, and an agent may not pass it on: without it, slate mcp uses ~/.slate");
  if (options.dryRun) {
    out("nothing was changed (--dry-run)");
    return left ? 1 : 0;
  }
  if (!options.yes) {
    if (!deps.confirm) {
      out("nothing was changed: there is no terminal to ask on. To make these changes, run the same command with --yes");
      return 1;
    }
    if (!(await deps.confirm(`Make ${todo.length === 1 ? "this change" : `these ${todo.length} changes`}? [y/N] `))) {
      out("nothing was changed");
      return 1;
    }
  }

  if (options.yes) out("");
  let done = 0;
  const { stopped } = await stoppable(async (signal) => {
    for (const row of todo) {
      try {
        say(row.agent.name, await apply(row, { ...deps, signal }, command, port));
        done++;
      } catch (err) {
        // The terminal wrote ^C where the row goes.
        if (signal.aborted) out("");
        say(row.agent.name, [`not connected: ${message(err)}`, ...(signal.aborted ? [] : byHand(row))]);
      }
      // Lets a signal that came during work without a pause be heard.
      await new Promise((resolve) => setImmediate(resolve));
      if (signal.aborted) return;
    }
  });
  if (stopped) return 130;
  if (done === 0) return 1;
  out("Start a new session in an agent for it to see the slate tools.");
  out("/slate:work, the hooks and the status line come with the Slate plugin, for Claude Code only; other agents get the tools and the server's instructions.");
  return left || done < todo.length ? 1 : 0;
}
