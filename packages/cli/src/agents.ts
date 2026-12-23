import { accessSync, constants, existsSync, statSync } from "node:fs";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { addEntry, beyondJson, inline, isObject, parseJsonc, readText } from "./json-edit.js";
import { DEFAULT_PORT } from "./local.js";
import type { RunResult, Runner } from "./run.js";

// The coding agents `slate connect` knows: where each keeps its user-wide MCP servers, and its own command to add one.
// Checked against each agent's documentation and, but for Cursor, its released CLI.

/** The machine as an agent definition sees it; tests give a scratch one. */
export interface Machine {
  env: NodeJS.ProcessEnv;
  home: string;
  run: Runner;
  /** The port `slate mcp` goes to without --port: the running server's, else the service's, else the default. */
  usualPort: number;
  /** A server is running, on `usualPort`: `slate mcp` goes to it before SLATE_PORT. */
  running?: boolean;
  /** The port of the slate service here; undefined without one, or for the default. */
  servicePort?: number;
  /** Whether the server on a port of this machine is slate. */
  isSlate(port: number): Promise<boolean>;
  /** Stops an agent's program that is running. */
  signal?: AbortSignal;
}

/** A server entry as agents write it: `command` and `args`, a `command` list (opencode), or a `url`. */
type Entry = Record<string, unknown>;

/** An entry in the way: slate on another port than the one asked for, or something else under slate's name. */
export interface Other {
  name: string;
  runs: string;
  /** Where it goes, when it is slate. */
  port?: number;
}

export type Found =
  /** `off`: the entry is there and turned off. `notes` are said beside it. */
  | { state: "connected"; name?: string; how: string; off?: true; notes?: string[] }
  | { state: "absent"; notes?: string[] }
  | { state: "other"; others: Other[] }
  /** Slate is there in a way of its own, which is not to be added beside: turned off by the user (`ok`), or on another port. */
  | { state: "kept"; why: string[]; ok?: true }
  | { state: "unreadable"; why: string };

export interface Want {
  /** The port asked for; undefined takes whatever an entry has. */
  port?: number;
  /** The words that would be registered. */
  command: string[];
}

export interface Agent {
  name: string;
  /** Its program on PATH, the first found. */
  bins: string[];
  /** For a program others share the name of: what its `mcp --help` says when it is this agent. */
  known?: RegExp;
  /** A folder that says the agent is, or was, used here. */
  folder(m: Machine): string;
  /** The files that may hold its servers; the first that exists, or else the first, is the one that changes. */
  files(m: Machine): string[];
  /** The file its command makes when there is none, when it is not the first of `files`. */
  newFile?(m: Machine, bin: string): Promise<string>;
  find(m: Machine, want: Want, bin: string | undefined): Promise<Found>;
  /** The arguments its program takes to add slate, or null when slate has to write the file itself. */
  add(command: string[], m: Machine, bin: string): Promise<string[] | null>;
  /** The file's text with slate added; only for an agent without a command. */
  edit?(text: string, command: string[]): string;
  /** What to add to the file by hand. */
  lines(command: string[]): string[];
  /** Its command loses comments, or refuses a file that has them. */
  strictJson?: true;
  /** What it takes to remove an entry. */
  remove(name: string): string;
}

/** The program `name` on PATH. Folders that last only as long as the command running now (npx, pnpm exec) are left out. */
export function which(env: NodeJS.ProcessEnv, name: string): string | undefined {
  for (const dir of (env.PATH ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(dir) || path.normalize(`${dir}/`).endsWith(path.normalize("/node_modules/.bin/"))) continue;
    const file = path.join(dir, name);
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch {}
  }
  return undefined;
}

/** Runs an agent's program from the home folder, so no project's settings are in play. */
export const ask = (m: Machine, bin: string, args: string[]): Promise<RunResult> => m.run(bin, args, { cwd: m.home, env: m.env, timeout: 60_000, ...(m.signal ? { signal: m.signal } : {}) });

/** What a program said, in one line without colours: its errors, or else its output. */
export const said = ({ stderr, stdout, code }: RunResult): string =>
  stripVTControlCharacters(stderr.trim() || stdout)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(" ") || `exit code ${code}`;

/** Words as they are typed in a shell. */
export const quote = (words: string[]) => words.map((w) => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replaceAll("'", `'\\''`)}'`)).join(" ");

const words = (entry: Entry): string[] => [entry.command, entry.args].flat().filter((w) => w !== undefined && w !== null).map(String);

/** The words that stand for slate before `mcp`: the program, the npm package, or a build's bin.js. */
const SLATE = /^slate$|(^|[\\/])slate$|^slateboard(@.+)?$|(slateboard|packages[\\/]cli)[\\/]dist[\\/]bin\.js$/;

/** What an entry comes to: slate, a server on this machine that may be slate, or something else; in words too. */
export function readEntry(entry: unknown): { kind: "slate" | "local" | "other"; port?: number; envPort?: number; runs: string } {
  if (!isObject(entry)) return { kind: "other", runs: "something slate cannot read" };
  const url = [entry.httpUrl, entry.url].find((u) => typeof u === "string") as string | undefined;
  if (url !== undefined) {
    const at = URL.canParse(url) ? new URL(url) : null;
    const local = at !== null && at.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(at.hostname) && /^\/mcp\/?$/.test(at.pathname);
    return local ? { kind: "local", port: Number(at.port || 80), runs: url } : { kind: "other", runs: url };
  }
  const all = words(entry);
  const runs = all.join(" ") || "nothing";
  const mcp = all.indexOf("mcp");
  if (mcp < 1 || !SLATE.test(all[mcp - 1]!)) return { kind: "other", runs };
  const gone = all.slice(0, mcp).find((w) => path.isAbsolute(w) && !existsSync(w));
  if (gone) return { kind: "other", runs: `${runs}, and ${gone} is not there` };
  const flag = all.findIndex((w, i) => i > mcp && /^--port(=|$)/.test(w));
  if (flag >= 0) return { kind: "slate", port: Number(all[flag]!.includes("=") ? all[flag]!.slice(7) : all[flag + 1]), runs };
  // `environment` is opencode's.
  const set = [entry.env, entry.environment].find((e) => isObject(e) && e.SLATE_PORT !== undefined && e.SLATE_PORT !== null) as Entry | undefined;
  return set ? { kind: "slate", envPort: Number(set.SLATE_PORT), runs: `SLATE_PORT=${String(set.SLATE_PORT)} ${runs}` } : { kind: "slate", runs };
}

/** The port an entry goes to, in the order of `resolvePort`: its flag, the running server, its SLATE_PORT, the usual one. */
const portOf = ({ port, envPort }: ReturnType<typeof readEntry>, m: Machine): number => port ?? (m.running ? undefined : envPort) ?? m.usualPort;

/** Whether an entry reaches the slate that is wanted. */
async function reaches(name: string, read: ReturnType<typeof readEntry>, want: Want, m: Machine): Promise<boolean> {
  const { kind, port } = read;
  if (kind === "other") return false;
  if (want.port !== undefined && portOf(read, m) !== want.port) return false;
  // Many tools serve MCP at a local /mcp (Figma's is on 3845), so a port that is not slate's own has to answer as slate.
  // Called slate, on the port asked for, it is slate, running or not.
  return kind === "slate" || (want.port !== undefined && name === "slate") || port === DEFAULT_PORT || port === m.servicePort || (await m.isSlate(port!));
}

/** slate among an agent's servers, whatever it is called there. */
async function judge(servers: [string, unknown][], want: Want, m: Machine): Promise<Found> {
  const others: Other[] = [];
  let turnedOff: Found | undefined;
  for (const [name, entry] of [...servers].sort(([a], [b]) => Number(b === "slate") - Number(a === "slate"))) {
    const read = readEntry(entry);
    const off = isObject(entry) && (entry.enabled === false || entry.disabled === true);
    if (await reaches(name, read, want, m)) {
      const found: Found = { state: "connected", name, how: `${name === "slate" ? "" : `as "${name}", `}${read.runs}` };
      if (!off) return found;
      turnedOff ??= { ...found, off };
      continue;
    }
    // Turned off, it lists no tools; only the name slate is still taken.
    if (off && name !== "slate") continue;
    // Slate on another port would list its tools a second time, whatever it is called.
    const port = portOf(read, m);
    if (read.kind === "slate" || (read.kind === "local" && want.port !== undefined && (await m.isSlate(port)))) others.push({ name, runs: read.runs, port });
    else if (name === "slate") others.push({ name, runs: read.runs });
  }
  if (turnedOff) return turnedOff;
  return others.length ? { state: "other", others } : { state: "absent" };
}

/** Reads every file in `files` for its servers. */
function readServers(files: string[], servers: (data: Record<string, unknown>) => unknown[]): [string, unknown][] | { why: string } {
  const all: [string, unknown][] = [];
  for (const file of files) {
    try {
      const text = readText(file);
      const data = text === null ? null : parseJsonc(text);
      if (!data) continue;
      for (const group of servers(data)) {
        if (group === undefined) continue;
        if (!isObject(group)) throw new Error("its list of MCP servers is not an object");
        all.push(...Object.entries(group));
      }
    } catch (err) {
      return { why: `cannot read ${file}: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  return all;
}

async function findIn(files: string[], want: Want, m: Machine, servers = (data: Record<string, unknown>): unknown[] => [data.mcpServers]): Promise<Found> {
  const all = readServers(files, servers);
  return "why" in all ? { state: "unreadable", why: all.why } : judge(all, want, m);
}

const stdio = ([command, ...args]: string[]) => ({ command, args });
/** The configuration most MCP clients take. */
export const mcpServersLines = (command: string[]) => [inline({ mcpServers: { slate: stdio(command) } })];
const under = (m: Machine, variable: string, ...fallback: string[]) => m.env[variable] || path.join(m.home, ...fallback);

/** The Slate plugin for Claude Code, which brings the MCP server itself; `projects` when it is not there for all of them. */
function claudePlugin(dir: string): { id: string; on: boolean; projects?: string[] } | null {
  const read = (file: string) => {
    try {
      return parseJsonc(readText(path.join(dir, file)) ?? "");
    } catch {
      return null;
    }
  };
  const plugins = read(path.join("plugins", "installed_plugins.json"))?.plugins;
  const [id, installs] = Object.entries(isObject(plugins) ? plugins : {}).find(([k]) => k.startsWith("slate@")) ?? [];
  if (id === undefined) return null;
  const enabled = read("settings.json")?.enabledPlugins;
  const list = (Array.isArray(installs) ? installs : [installs]).filter(isObject);
  const everywhere = list.length === 0 || list.some((i) => i.scope !== "project" && i.scope !== "local");
  const projects = [...new Set(list.map((i) => String(i.projectPath ?? "one project")))];
  return { id, on: !(isObject(enabled) && enabled[id] === false), ...(everywhere ? {} : { projects }) };
}

const opencodeMajor = async (m: Machine, bin: string) => Number(/(\d+)\./.exec((await ask(m, bin, ["--version"])).stdout)?.[1] ?? 2);

export const AGENTS: Agent[] = [
  {
    name: "Claude Code",
    bins: ["claude"],
    folder: (m) => under(m, "CLAUDE_CONFIG_DIR", ".claude"),
    files: (m) => [path.join(m.env.CLAUDE_CONFIG_DIR || m.home, ".claude.json")],
    async find(m, want) {
      const file = this.files(m)[0]!;
      const user = await findIn([file], want, m);
      const plugin = claudePlugin(this.folder(m));
      if (!plugin) return user;
      const elsewhere = want.port !== undefined && want.port !== m.usualPort;
      if (plugin.projects) {
        // Everywhere else Claude Code has only the user's own entries.
        const notes = [`the Slate plugin is installed only in ${plugin.projects.join(", ")}${elsewhere ? `, and goes to port ${m.usualPort} there` : ""}`];
        return user.state === "connected" || user.state === "absent" ? { ...user, notes } : user;
      }

      const byHand = quote(["claude", "mcp", "add", "--scope", "user", "slate", "--", ...want.command]);
      if (!plugin.on) {
        if (user.state !== "absent") return user;
        return { state: "kept", ok: true, why: [`the Slate plugin is installed and turned off; to turn it on: claude plugin enable ${plugin.id} --scope user`, `or, to connect without it: ${byHand}`] };
      }
      const others = user.state === "other" ? user.others : [];
      // The plugin's command is `slate mcp`, without a port.
      if (elsewhere) {
        const off = `claude plugin disable ${plugin.id} --scope user`;
        if (user.state === "connected") return { ...user, notes: [`the Slate plugin is on too, and goes to port ${m.usualPort}; to turn it off: ${off}`] };
        return {
          state: "kept",
          why: [
            `the Slate plugin connects it to port ${m.usualPort}, not ${want.port}, and has no port of its own to set`,
            ...others.map(({ name, runs }) => `it also has a server named ${name}, which runs: ${runs}`),
            `to run slate itself on ${want.port}, where the plugin then finds it: slate service install --port ${want.port}`,
            "or, without the plugin's commands, run these in turn:",
            ...[...others.map(({ name }) => this.remove(name)), off, byHand].map((c) => `  ${c}`),
          ],
        };
      }
      const twice = user.state === "connected" ? [user.name!] : others.filter((o) => o.port !== undefined).map((o) => o.name);
      return { state: "connected", how: "the Slate plugin", notes: twice.map((name) => `also added by hand, and one is enough: ${this.remove(name)}`) };
    },
    add: async (command) => ["mcp", "add", "--scope", "user", "slate", "--", ...command],
    lines: mcpServersLines,
    remove: (name) => quote(["claude", "mcp", "remove", "--scope", "user", name]),
  },
  {
    name: "Codex",
    bins: ["codex"],
    folder: (m) => under(m, "CODEX_HOME", ".codex"),
    files: (m) => [path.join(under(m, "CODEX_HOME", ".codex"), "config.toml")],
    // TOML, which Node cannot read: Codex reads it for us.
    async find(m, want, bin) {
      if (!bin) return { state: "absent" };
      const got = await ask(m, bin, ["mcp", "list", "--json"]);
      if (got.code !== 0) return { state: "unreadable", why: `codex mcp list --json: ${said(got)}` };
      let list: unknown;
      try {
        list = JSON.parse(got.stdout);
      } catch {}
      // Without the list, adding could replace an entry nobody was told about.
      if (!Array.isArray(list) || !list.every((s) => isObject(s) && typeof s.name === "string" && isObject(s.transport))) {
        return { state: "unreadable", why: "codex mcp list --json did not answer with a list of servers; update Codex, then run slate connect again" };
      }
      return judge(
        (list as { name: string; enabled?: boolean; transport: Entry }[]).map(({ name, enabled, transport }) => [name, { ...transport, enabled }]),
        want,
        m,
      );
    },
    add: async (command) => ["mcp", "add", "slate", "--", ...command],
    lines: ([command, ...args]) => ["[mcp_servers.slate]", `command = ${JSON.stringify(command)}`, `args = ${inline(args)}`],
    remove: (name) => quote(["codex", "mcp", "remove", name]),
  },
  {
    name: "Gemini CLI",
    bins: ["gemini"],
    folder: (m) => path.join(m.env.GEMINI_CLI_HOME || m.home, ".gemini"),
    files: (m) => [path.join(m.env.GEMINI_CLI_HOME || m.home, ".gemini", "settings.json")],
    async find(m, want) {
      return findIn(this.files(m), want, m);
    },
    add: async ([program, ...args]) => ["mcp", "add", "--scope", "user", "slate", program!, "--", ...args],
    lines: mcpServersLines,
    remove: (name) => quote(["gemini", "mcp", "remove", "--scope", "user", name]),
  },
  {
    name: "Cursor",
    // Its folder says it is here, made when it first starts: nothing has to be run, and other programs are called cursor.
    bins: [],
    folder: (m) => path.join(m.home, ".cursor"),
    files: (m) => [path.join(m.home, ".cursor", "mcp.json")],
    async find(m, want) {
      return findIn(this.files(m), want, m);
    },
    add: async () => null,
    edit: (text, command) => addEntry(text, "mcpServers", "slate", { type: "stdio", ...stdio(command) }),
    lines: (command) => [inline({ mcpServers: { slate: { type: "stdio", ...stdio(command) } } })],
    remove: (name) => `delete "${name}" from the file`,
  },
  {
    name: "opencode",
    bins: ["opencode"],
    folder: (m) => path.join(under(m, "XDG_CONFIG_HOME", ".config"), "opencode"),
    files: (m) => ["opencode.json", "opencode.jsonc"].map((f) => path.join(under(m, "XDG_CONFIG_HOME", ".config"), "opencode", f)),
    async newFile(m, bin) {
      return this.files(m)[(await opencodeMajor(m, bin)) >= 2 ? 0 : 1]!;
    },
    async find(m, want) {
      // Version 2 keeps servers in mcp.servers, version 1 in mcp itself.
      return findIn(this.files(m), want, m, ({ mcp }) => (isObject(mcp) ? [mcp.servers, Object.fromEntries(Object.entries(mcp).filter(([, v]) => isObject(v) && ("command" in v || "url" in v)))] : [mcp]));
    },
    // Version 1 has no --global: away from a project, it writes the global file.
    add: async (command, m, bin) => ["mcp", "add", ...((await opencodeMajor(m, bin)) >= 2 ? ["--global"] : []), "slate", "--", ...command],
    lines: (command) => [inline({ mcp: { servers: { slate: { type: "local", command } } } })],
    remove: (name) => `delete "${name}" from the file`,
  },
  {
    name: "GitHub Copilot CLI",
    bins: ["copilot"],
    known: /MCP server/,
    folder: (m) => under(m, "COPILOT_HOME", ".copilot"),
    files: (m) => [path.join(under(m, "COPILOT_HOME", ".copilot"), "mcp-config.json")],
    async find(m, want) {
      return findIn(this.files(m), want, m);
    },
    add: async (command) => ["mcp", "add", "slate", "--", ...command],
    lines: mcpServersLines,
    strictJson: true,
    remove: (name) => quote(["copilot", "mcp", "remove", name]),
  },
  {
    name: "Pi",
    bins: ["pi"],
    known: /pi mcp add/,
    folder: (m) => under(m, "PI_CODING_AGENT_DIR", ".pi", "agent"),
    files: (m) => [path.join(under(m, "PI_CODING_AGENT_DIR", ".pi", "agent"), "mcp.json")],
    async find(m, want) {
      return findIn(this.files(m), want, m);
    },
    add: async (command) => ["mcp", "add", "slate", "--", ...command],
    lines: mcpServersLines,
    strictJson: true,
    remove: (name) => quote(["pi", "mcp", "remove", name]),
  },
];

/** The agent's program, or undefined when there is none or it is another of that name. */
export async function program(agent: Agent, m: Machine): Promise<string | undefined> {
  const bin = agent.bins.map((b) => which(m.env, b)).find((b) => b !== undefined);
  if (!bin || !agent.known) return bin;
  const help = await ask(m, bin, ["mcp", "--help"]);
  return agent.known.test(help.stdout + help.stderr) ? bin : undefined;
}

/** What in `file` the agent's own command would drop, or refuse; null when there is nothing. */
export const needsHand = (agent: Agent, file: string): string | null => (agent.strictJson ? beyondJson(readText(file) ?? "") : null);
