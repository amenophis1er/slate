import { parseArgs } from "node:util";

export class UsageError extends Error {}

export const SERVICE_ACTIONS = ["install", "uninstall", "start", "stop", "restart", "status"] as const;
export type ServiceAction = (typeof SERVICE_ACTIONS)[number];

export const ARCH_ACTIONS = ["generate", "check", "verify"] as const;
export type ArchAction = (typeof ARCH_ACTIONS)[number];

export type Command =
  | { name: "start"; daemon: boolean; service: boolean; open: boolean; port?: string }
  | { name: "stop"; port?: string }
  | { name: "restart"; port?: string }
  | { name: "status"; port?: string }
  | { name: "service"; action: ServiceAction; port?: string }
  | { name: "upgrade"; check: boolean }
  | { name: "doctor"; port?: string }
  | { name: "mcp"; port?: string }
  | { name: "ws-add"; workspace: string; path: string; port?: string }
  /** `slate project path <project> [<folder>]`: the project's repository moved to `folder` (default: here). */
  | { name: "project-path"; project: string; dir: string; port?: string }
  /** `slate ws path <workspace> [<folder>]`: the workspace's folder moved to `folder` (default: here). */
  | { name: "ws-path"; workspace: string; dir: string; port?: string }
  | { name: "ws-scan"; workspace: string; register: boolean; port?: string }
  | { name: "scan-todos"; add: boolean; port?: string }
  | { name: "add"; title: string; status?: string; milestone?: string; blockedBy: string[]; port?: string }
  /** `milestone: null` (from `--milestone none`) asks for items without a milestone. */
  | { name: "next"; milestone?: string | null; port?: string }
  /** `slate start <item>`: a branch for the item, checked out, and the item moved to the first active column. */
  | { name: "start-item"; item: string; port?: string }
  | { name: "current"; port?: string }
  /** `require` and `shippedCheck` turn a policy on at install; `file` is the message `check` reads. */
  | { name: "hooks"; action: "install" | "uninstall" | "status" | "check"; require?: boolean; shippedCheck?: boolean; file?: string; port?: string }
  /** `slate arch`: the architecture map of the repository (no server involved). */
  | { name: "arch"; action: ArchAction; root?: string; file?: string; write: boolean; out?: string }
  | { name: "ls"; all: boolean; status?: string; milestone?: string; port?: string }
  | { name: "show"; item?: string; port?: string }
  | { name: "mv"; item: string; column: string; top: boolean; port?: string }
  | { name: "done"; item?: string; commit?: string; port?: string }
  /** `slate shipped [<ref>]`: the items the commits new in `ref` name move to done. */
  | { name: "shipped"; ref?: string; since?: string; check: boolean; dryRun: boolean; port?: string }
  /** `slate site push <dir>`: a folder becomes a site artifact, or replaces one. */
  | { name: "site-push"; dir: string; title?: string; to?: string; personal: boolean; entry?: string; port?: string }
  | { name: "export"; project?: string; output?: string; port?: string }
  | { name: "import"; file: string; project?: string; dryRun: boolean; prune: boolean; force: boolean; port?: string }
  | { name: "version" }
  | { name: "help" };

const port = { port: { type: "string" } } as const;

/** Parses flags strictly; `positionals` is the exact count or a [min, max] range. */
type Options = NonNullable<NonNullable<Parameters<typeof parseArgs>[0]>["options"]>;

function parse(args: string[], options: Options, positionals: number | [number, number], usage: string) {
  const [min, max] = typeof positionals === "number" ? [positionals, positionals] : positionals;
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (err) {
    throw new UsageError(`${(err as Error).message.split("\n")[0]}; usage: ${usage}`);
  }
  if (parsed.positionals.length < min || parsed.positionals.length > max) throw new UsageError(`usage: ${usage}`);
  return parsed as { values: Record<string, string | boolean | string[] | undefined>; positionals: string[] };
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const withPort = (values: Record<string, unknown>) => (str(values.port) !== undefined ? { port: str(values.port)! } : {});

export function parseCommand(argv: string[]): Command {
  const [command, ...rest] = argv;
  switch (command) {
    case undefined:
      return { name: "start", daemon: false, service: false, open: true };
    case "start": {
      const { values, positionals } = parse(
        rest,
        { daemon: { type: "boolean" }, service: { type: "boolean" }, ...port },
        [0, 1],
        "slate start [--daemon | --service] [--port <n>]  or  slate start <item>",
      );
      if (positionals[0] !== undefined) {
        if (values.daemon || values.service) throw new UsageError("slate start <item> takes no --daemon or --service");
        return { name: "start-item", item: positionals[0], ...withPort(values) };
      }
      if (values.daemon && values.service) throw new UsageError("--daemon and --service cannot be combined");
      return { name: "start", daemon: values.daemon === true, service: values.service === true, open: false, ...withPort(values) };
    }
    case "ls": {
      const { values } = parse(rest, { all: { type: "boolean" }, status: { type: "string" }, milestone: { type: "string" }, ...port }, 0, "slate ls [--all] [--status <column>] [--milestone <name>]");
      return {
        name: "ls",
        all: values.all === true,
        ...(str(values.status) ? { status: str(values.status)! } : {}),
        ...(str(values.milestone) ? { milestone: str(values.milestone)! } : {}),
        ...withPort(values),
      };
    }
    case "show": {
      const { values, positionals } = parse(rest, port, [0, 1], "slate show [item]");
      return { name: "show", ...(positionals[0] ? { item: positionals[0] } : {}), ...withPort(values) };
    }
    case "mv": {
      const { values, positionals } = parse(rest, { top: { type: "boolean" }, ...port }, 2, "slate mv <item> <column> [--top]");
      return { name: "mv", item: positionals[0]!, column: positionals[1]!, top: values.top === true, ...withPort(values) };
    }
    case "done": {
      const { values, positionals } = parse(rest, { commit: { type: "string" }, ...port }, [0, 1], "slate done [item] [--commit <sha>|HEAD]");
      return { name: "done", ...(positionals[0] ? { item: positionals[0] } : {}), ...(str(values.commit) ? { commit: str(values.commit)! } : {}), ...withPort(values) };
    }
    case "shipped": {
      const usage = "slate shipped [<ref>] [--since <ref>] [--check | --dry-run]";
      const { values, positionals } = parse(rest, { since: { type: "string" }, check: { type: "boolean" }, "dry-run": { type: "boolean" }, ...port }, [0, 1], usage);
      if (values.check && values["dry-run"]) throw new UsageError(`--check and --dry-run cannot be combined; usage: ${usage}`);
      return {
        name: "shipped",
        ...(positionals[0] ? { ref: positionals[0] } : {}),
        ...(str(values.since) ? { since: str(values.since)! } : {}),
        check: values.check === true,
        dryRun: values["dry-run"] === true,
        ...withPort(values),
      };
    }
    case "site": {
      const usage = "slate site push <dir> [--title <t>] [--to <artifact>] [--personal] [--entry <file>]";
      const [action, ...more] = rest;
      if (action !== "push") throw new UsageError(`usage: ${usage}`);
      const { values, positionals } = parse(more, { title: { type: "string" }, to: { type: "string" }, personal: { type: "boolean" }, entry: { type: "string" }, ...port }, 1, usage);
      if (values.to && values.personal) throw new UsageError(`--to and --personal cannot be combined; usage: ${usage}`);
      return {
        name: "site-push",
        dir: positionals[0]!,
        ...(str(values.title) ? { title: str(values.title)! } : {}),
        ...(str(values.to) ? { to: str(values.to)! } : {}),
        personal: values.personal === true,
        ...(str(values.entry) ? { entry: str(values.entry)! } : {}),
        ...withPort(values),
      };
    }
    case "current": {
      const { values } = parse(rest, port, 0, "slate current [--port <n>]");
      return { name: "current", ...withPort(values) };
    }
    case "stop":
    case "restart":
    case "status":
    case "doctor":
    case "mcp": {
      const { values } = parse(rest, port, 0, `slate ${command} [--port <n>]`);
      return { name: command, ...withPort(values) };
    }
    case "next": {
      const { values } = parse(rest, { milestone: { type: "string" }, ...port }, 0, "slate next [--milestone <name>|none] [--port <n>]");
      const milestone = str(values.milestone)?.trim();
      if (milestone === "") throw new UsageError("the milestone cannot be empty; use --milestone none for items without one");
      return { name: "next", ...(milestone === undefined ? {} : { milestone: milestone === "none" ? null : milestone }), ...withPort(values) };
    }
    case "service": {
      const [action, ...more] = rest;
      const usage = `slate service ${SERVICE_ACTIONS.join("|")}`;
      if (!SERVICE_ACTIONS.includes(action as ServiceAction)) throw new UsageError(`usage: ${usage}`);
      const { values } = parse(more, action === "install" ? port : {}, 0, action === "install" ? "slate service install [--port <n>]" : usage);
      return { name: "service", action: action as ServiceAction, ...withPort(values) };
    }
    case "hooks": {
      const [action, ...more] = rest;
      const usage = "slate hooks install [--require] [--shipped-check] | uninstall | status | check <message-file>";
      if (action === "install") {
        const { values } = parse(more, { require: { type: "boolean" }, "shipped-check": { type: "boolean" } }, 0, usage);
        return { name: "hooks", action, ...(values.require === true ? { require: true } : {}), ...(values["shipped-check"] === true ? { shippedCheck: true } : {}) };
      }
      if (action === "check") {
        const { values, positionals } = parse(more, port, 1, usage);
        return { name: "hooks", action, file: positionals[0]!, ...withPort(values) };
      }
      if (action !== "uninstall" && action !== "status") throw new UsageError(`usage: ${usage}`);
      parse(more, {}, 0, usage);
      return { name: "hooks", action };
    }
    case "arch": {
      const usage = "slate arch [generate [--out <dir>]|check|verify [file] [--write]] [--root <dir>]";
      const [first, ...more] = rest;
      const action = (ARCH_ACTIONS as readonly string[]).includes(first ?? "") ? (first as ArchAction) : undefined;
      const { values, positionals } = parse(action ? more : rest, { root: { type: "string" }, write: { type: "boolean" }, out: { type: "string" } }, [0, action === "verify" ? 1 : 0], usage);
      if (values.write && action !== "verify") throw new UsageError(`--write is for slate arch verify; usage: ${usage}`);
      if (str(values.out) && action !== "generate") throw new UsageError(`--out is for slate arch generate; usage: ${usage}`);
      return {
        name: "arch",
        action: action ?? "check",
        ...(str(values.root) ? { root: str(values.root)! } : {}),
        ...(positionals[0] ? { file: positionals[0] } : {}),
        write: values.write === true,
        ...(str(values.out) ? { out: str(values.out)! } : {}),
      };
    }
    case "upgrade": {
      const { values } = parse(rest, { check: { type: "boolean" } }, 0, "slate upgrade [--check]");
      return { name: "upgrade", check: values.check === true };
    }
    case "project": {
      const [sub, ...more] = rest;
      const usage = "slate project path <project> [<folder>]";
      if (sub !== "path") throw new UsageError(`usage: ${usage}`);
      const { values, positionals } = parse(more, { ...port }, [1, 2], usage);
      return { name: "project-path", project: positionals[0]!, dir: positionals[1] ?? ".", ...withPort(values) };
    }
    case "ws": {
      const [sub, ...more] = rest;
      if (sub === "add") {
        const { values, positionals } = parse(more, port, 2, "slate ws add <name> <path>");
        return { name: "ws-add", workspace: positionals[0]!, path: positionals[1]!, ...withPort(values) };
      }
      if (sub === "scan") {
        const { values, positionals } = parse(more, { register: { type: "boolean" }, ...port }, 1, "slate ws scan <name> [--register]");
        return { name: "ws-scan", workspace: positionals[0]!, register: values.register === true, ...withPort(values) };
      }
      if (sub === "path") {
        const { values, positionals } = parse(more, { ...port }, [1, 2], "slate ws path <workspace> [<folder>]");
        return { name: "ws-path", workspace: positionals[0]!, dir: positionals[1] ?? ".", ...withPort(values) };
      }
      throw new UsageError("usage: slate ws add <name> <path> | slate ws scan <name> [--register] | slate ws path <workspace> [<folder>]");
    }
    case "scan": {
      const [sub, ...more] = rest;
      if (sub !== "todos") throw new UsageError("usage: slate scan todos [--add]");
      const { values } = parse(more, { add: { type: "boolean" }, ...port }, 0, "slate scan todos [--add] [--port <n>]");
      return { name: "scan-todos", add: values.add === true, ...withPort(values) };
    }
    case "add": {
      const { values, positionals } = parse(
        rest,
        { status: { type: "string" }, milestone: { type: "string" }, "blocked-by": { type: "string", multiple: true }, ...port },
        1,
        'slate add "title" [--status <key>] [--milestone <name>] [--blocked-by <id>]...',
      );
      const title = positionals[0]!.trim();
      if (!title) throw new UsageError("the item title cannot be empty");
      return {
        name: "add",
        title,
        ...(str(values.status) ? { status: str(values.status)! } : {}),
        ...(str(values.milestone) ? { milestone: str(values.milestone)! } : {}),
        blockedBy: (values["blocked-by"] as string[] | undefined) ?? [],
        ...withPort(values),
      };
    }
    case "export": {
      const { values, positionals } = parse(rest, { output: { type: "string", short: "o" }, ...port }, [0, 1], "slate export [project] [-o <file>] [--port <n>]");
      return {
        name: "export",
        ...(positionals[0] ? { project: positionals[0] } : {}),
        ...(str(values.output) ? { output: str(values.output)! } : {}),
        ...withPort(values),
      };
    }
    case "import": {
      const { values, positionals } = parse(
        rest,
        { project: { type: "string" }, "dry-run": { type: "boolean" }, prune: { type: "boolean" }, force: { type: "boolean" }, ...port },
        1,
        "slate import <file> [--project <name|id>] [--dry-run] [--prune] [--force]",
      );
      return {
        name: "import",
        file: positionals[0]!,
        ...(str(values.project) ? { project: str(values.project)! } : {}),
        dryRun: values["dry-run"] === true,
        prune: values.prune === true,
        force: values.force === true,
        ...withPort(values),
      };
    }
    case "--version":
    case "-v":
    case "version":
      return { name: "version" };
    case "help":
    case "--help":
    case "-h":
      return { name: "help" };
    default:
      throw new UsageError(`unknown command: ${command}`);
  }
}
