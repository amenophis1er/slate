import { parseArgs } from "node:util";
import type { ArtifactKind, RefType } from "@slate/core";
import type { CreateArtifactOptions, ExportArtifactOptions, UpdateArtifactOptions } from "./artifact.js";
import type { DecideManyOptions, DecideOptions } from "./issues.js";
import type { FindingState } from "@slate/core";
import type { About } from "./review.js";
import type { PostOptions } from "./thread.js";
import type { ProjectSettings } from "./manage.js";
import type { WaitOptions } from "./wait.js";
import type { EditOptions, LinkWord, SearchOptions } from "./items.js";

export class UsageError extends Error {}

export interface FindingInput {
  severity: string;
  text: string;
  file?: string;
  line?: number;
}

export const SERVICE_ACTIONS = ["install", "uninstall", "start", "stop", "restart", "status"] as const;
export type ServiceAction = (typeof SERVICE_ACTIONS)[number];

export const ARCH_ACTIONS = ["generate", "check", "verify"] as const;
export type ArchAction = (typeof ARCH_ACTIONS)[number];

// Kept here rather than imported from core: parsing must not load it. A test holds them to core's lists.
export const KINDS: readonly ArtifactKind[] = ["markdown", "sheet", "html", "canvas", "design", "site"];
export const REF_TYPES: readonly RefType[] = ["file", "url", "commit", "pr", "artifact"];
const LINK_WORDS: readonly LinkWord[] = ["blocks", "blocked-by", "relates"];

export type Command =
  | { name: "start"; daemon: boolean; service: boolean; open: boolean; port?: string }
  | { name: "stop"; port?: string }
  | { name: "restart"; port?: string }
  | { name: "status"; port?: string }
  | { name: "service"; action: ServiceAction; port?: string }
  | { name: "upgrade"; check: boolean }
  | { name: "doctor"; port?: string }
  | { name: "mcp"; port?: string }
  /** `slate connect`: `slate mcp` registered with the coding agents on this machine. */
  | { name: "connect"; list: boolean; yes: boolean; dryRun: boolean; port?: string }
  | { name: "ws-add"; workspace: string; path: string; port?: string }
  /** `slate project path <project> [<folder>]`: the project's repository moved to `folder` (default: here). */
  | { name: "project-path"; project: string; dir: string; port?: string }
  /** `slate project pin [<project>]`: at the end of the user's list, or at a place in it. */
  | { name: "project-pin"; project?: string; at?: number; port?: string }
  | { name: "project-unpin"; project?: string; port?: string }
  /** `slate project pins`: the user's pinned projects, in their order. */
  | { name: "project-pins"; json?: true; port?: string }
  /** `slate project add <name>`: a project, without a repository unless `path` names one. */
  | { name: "project-add"; project: string; path?: string; workspace?: string; port?: string }
  | { name: "project-ls"; workspace?: string; archived: boolean; json?: true; port?: string }
  | { name: "project-show"; project?: string; json?: true; port?: string }
  | { name: "project-set"; project?: string; settings: ProjectSettings; port?: string }
  | { name: "project-archive"; project?: string; archived: boolean; port?: string }
  | { name: "project-rm"; project: string; yes: boolean; port?: string }
  | { name: "ws-ls"; json?: true; port?: string }
  | { name: "ws-rename"; workspace: string; to: string; port?: string }
  | { name: "ws-rm"; workspace: string; yes: boolean; port?: string }
  | { name: "ws-export"; workspace: string; output?: string; port?: string }
  /** `slate columns`: a project's or a workspace's; `file` may be `-`, for stdin. */
  | { name: "columns"; workspace?: string; project?: string; json?: true; port?: string }
  | { name: "columns-set"; workspace?: string; project?: string; file: string; remap: Record<string, string>; port?: string }
  | { name: "columns-reset"; project?: string; remap: Record<string, string>; port?: string }
  /** `slate add --from <file>`: many at once. */
  | { name: "add-many"; file: string; project?: string; port?: string }
  | { name: "rm"; item: string; yes: boolean; port?: string }
  | { name: "touched"; item?: string; milestone?: string | null; project?: string; json?: true; port?: string }
  | { name: "moves"; item?: string; project?: string; since?: string; until?: string; json?: true; port?: string }
  /** `slate ws path <workspace> [<folder>]`: the workspace's folder moved to `folder` (default: here). */
  | { name: "ws-path"; workspace: string; dir: string; port?: string }
  | { name: "ws-scan"; workspace: string; register: boolean; port?: string }
  | { name: "scan-todos"; add: boolean; project?: string; port?: string }
  | { name: "add"; title: string; status?: string; milestone?: string; blockedBy: string[]; details?: string; detailsFile?: string; priority?: number; tags?: string[]; project?: string; top?: true; after?: string; before?: string; port?: string }
  /** `slate issue "title"`: a report in a project's inbox; `project` may be a path here. */
  | { name: "issue"; title: string; details?: string; detailsFile?: string; fingerprint?: string; by?: string; project?: string; port?: string }
  /** `slate issues`: the inbox; `project` may be a path here too. */
  | { name: "issues-ls"; state: "open" | "closed" | "all"; project?: string; json?: true; port?: string }
  | { name: "issues-show"; issue: string; json?: true; port?: string }
  | ({ name: "issues-decide"; port?: string } & DecideOptions)
  | ({ name: "issues-decide-many"; port?: string } & DecideManyOptions)
  /** `slate thread [item]`: the messages left on an item; `slate questions`: the open ones for the user. */
  | { name: "thread"; item?: string; project?: string; json?: true; port?: string }
  | ({ name: "wait"; json?: true; port?: string } & WaitOptions)
  | { name: "wait-allow"; item?: string; wakes: number; port?: string }
  | { name: "questions"; workspace?: string; project?: string; json?: true; port?: string }
  /** `text` may be `-`, for stdin. */
  | ({ name: "thread-post"; by?: string; port?: string } & Omit<PostOptions, "by">)
  | { name: "thread-resolve"; message: string; answer?: string; by?: string; port?: string }
  | { name: "thread-rm"; message: string; port?: string }
  /** `slate review`: the reviews of an item's work. */
  | { name: "review"; item?: string; all?: true; as?: string; json?: true; port?: string }
  | { name: "review-show"; review: string; all?: true; as?: string; json?: true; port?: string }
  | ({ name: "review-start"; by?: string; port?: string } & About)
  /** `summary` may be `-`, for stdin, and `findingsFile` too, but not both. */
  | ({ name: "review-file"; review?: string; verdict: "clear" | "changes"; summary?: string; findings: FindingInput[]; findingsFile?: string; by?: string; port?: string } & About)
  | { name: "review-settle"; findings: string[]; state: FindingState; commit?: string; reason?: string; of?: string; by?: string; port?: string }
  | { name: "review-rm"; review: string; port?: string }
  /** `milestone: null` (from `--milestone none`) asks for items without a milestone. */
  | { name: "next"; milestone?: string | null; project?: string; json?: true; port?: string }
  /** `slate start <item>`: a branch for the item, checked out, and the item moved to the first active column. */
  | { name: "start-item"; item: string; port?: string }
  | { name: "current"; json?: true; port?: string }
  /** `require` and `shippedCheck` turn a policy on at install; `file` is the message `check` reads. */
  | { name: "hooks"; action: "install" | "uninstall" | "status" | "check"; require?: boolean; shippedCheck?: boolean; file?: string; port?: string }
  /** `slate arch`: the architecture map of the repository (no server involved). */
  | { name: "arch"; action: ArchAction; root?: string; file?: string; write: boolean; out?: string }
  | { name: "ls"; all: boolean; status?: string; milestone?: string; project?: string; json?: true; port?: string }
  | { name: "show"; item?: string; json?: true; port?: string }
  | ({ name: "search"; port?: string } & SearchOptions)
  /** `detailsFile` is a path, or `-` for stdin. */
  | ({ name: "edit"; detailsFile?: string; port?: string } & EditOptions)
  | { name: "tick"; item?: string; point?: string; under?: string; done: boolean; port?: string }
  | { name: "claim"; item?: string; by?: string; minutes?: number; force: boolean; port?: string }
  | { name: "release"; item?: string; by?: string; force: boolean; port?: string }
  | { name: "link"; from: string; kind: LinkWord; to: string; remove: boolean; port?: string }
  | { name: "ref-add"; item?: string; target: string; type?: RefType; label?: string; port?: string }
  | { name: "ref-rm"; item?: string; ref: string; port?: string }
  | { name: "ref-show"; item?: string; ref: string; full: boolean; port?: string }
  | { name: "overview"; json?: true; port?: string }
  | { name: "stats"; project?: string; workspace?: string; allProjects?: true; json?: true; port?: string }
  | { name: "artifact-ls"; item?: string; personal: boolean; project?: string; json?: true; port?: string }
  | { name: "artifact-show"; artifact: string; revision?: number; json?: true; port?: string }
  | ({ name: "artifact-export"; port?: string } & ExportArtifactOptions)
  | ({ name: "artifact-create"; port?: string } & CreateArtifactOptions)
  | ({ name: "artifact-update"; port?: string } & UpdateArtifactOptions)
  | { name: "artifact-guide"; kind: ArtifactKind }
  | { name: "artifact-revisions"; artifact: string; json?: true; port?: string }
  | { name: "artifact-restore"; artifact: string; revision: number; port?: string }
  | { name: "artifact-mv"; artifact: string; project?: string; personal: boolean; item?: string; port?: string }
  | { name: "artifact-rm"; artifact: string; yes: boolean; port?: string }
  | { name: "artifact-focus"; json?: true; port?: string }
  | { name: "mv"; item: string; column: string; top?: true; after?: string; before?: string; port?: string }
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
    const [message] = (err as Error).message.split("\n");
    const dash = message!.includes("ambiguous") ? " (a value that starts with a dash is given as --option=<value>)" : "";
    throw new UsageError(`${message}${dash}; usage: ${usage}`);
  }
  if (parsed.positionals.length < min || parsed.positionals.length > max) throw new UsageError(`usage: ${usage}`);
  return parsed as { values: Record<string, string | boolean | string[] | undefined>; positionals: string[] };
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
/** The string options given, under the names a command knows them by. */
function strings<K extends string>(values: Record<string, unknown>, ...names: K[]): { [P in K]?: string } {
  const given = names.filter((n) => str(values[n]) !== undefined);
  for (const n of given) if (str(values[n])!.trim() === "") throw new UsageError(`--${n} cannot be empty`);
  return Object.fromEntries(given.map((n) => [n, values[n]])) as { [P in K]?: string };
}
/** A key, a name or an id, in place of the cwd's project. */
const projectFlag = { project: { type: "string" } } as const;
const jsonFlag = { json: { type: "boolean" } } as const;
const withJson = (values: Record<string, unknown>) => (values.json === true ? { json: true as const } : {});

function whole<K extends string>(values: Record<string, unknown>, name: K, min: number, max: number): { [P in K]?: number } {
  const given = str(values[name]);
  if (given === undefined) return {};
  const n = Number(given);
  if (!/^\d+$/.test(given.trim()) || n < min || n > max) throw new UsageError(`--${name} is a whole number${max === Number.MAX_SAFE_INTEGER ? ` from ${min}` : ` from ${min} to ${max}`}, not '${given}'`);
  return { [name]: n } as { [P in K]?: number };
}

const yesFlag = { yes: { type: "boolean", short: "y" } } as const;
/** Where in its column; at most one of them. */
const placeFlags = { top: { type: "boolean" }, after: { type: "string" }, before: { type: "string" } } as const;
function place(values: Record<string, unknown>, usage: string): { top?: true; after?: string; before?: string } {
  if (["top", "after", "before"].filter((k) => values[k] !== undefined).length > 1) throw new UsageError(`pass one of --top, --after or --before; usage: ${usage}`);
  return { ...(values.top ? { top: true as const } : {}), ...strings(values, "after", "before") };
}

/** `--remap old=new`, any number of times. */
function remaps(values: Record<string, unknown>, usage: string): Record<string, string> {
  return Object.fromEntries(
    ((values.remap as string[] | undefined) ?? []).map((given) => {
      const at = given.indexOf("=");
      if (at !== given.lastIndexOf("=")) throw new UsageError(`--remap ${given} has more than one =, so where the old name ends is not clear; change this one on the page`);
      const pair = [given.slice(0, at).trim(), given.slice(at + 1).trim()];
      if (at < 1 || !pair[0] || !pair[1]) throw new UsageError(`--remap is <old>=<new>, not '${given}'; usage: ${usage}`);
      return pair;
    }),
  );
}

/** `--milestone <m>|none`. */
function milestoneOf(values: Record<string, unknown>): { milestone?: string | null } {
  const given = strings(values, "milestone").milestone?.trim();
  return given === undefined ? {} : { milestone: given === "none" ? null : given };
}

function oneOf<T extends string>(list: readonly T[], given: string, what: string): T {
  if (!(list as readonly string[]).includes(given)) throw new UsageError(`${what} is one of ${list.join(", ")}, not '${given}'`);
  return given as T;
}

/** The fields `add` and `edit` share. `--tags a,b`; `--details-file -` reads stdin. */
const fieldOptions = { details: { type: "string" }, "details-file": { type: "string" }, priority: { type: "string" }, tags: { type: "string", multiple: true } } as const;
function fields(values: Record<string, unknown>): { details?: string; detailsFile?: string; priority?: number; tags?: string[] } {
  const [details, file, tags] = [str(values.details), str(values["details-file"]), values.tags as string[] | undefined];
  if (details !== undefined && file !== undefined) throw new UsageError("pass --details or --details-file, not both");
  if (details === "-") throw new UsageError("--details takes the text; --details-file - reads stdin");
  if (file === "") throw new UsageError("--details-file is a path, or - for stdin");
  return {
    ...(details === undefined ? {} : { details }),
    ...(file === undefined ? {} : { detailsFile: file }),
    ...whole(values, "priority", 0, 3),
    ...(tags === undefined ? {} : { tags: tags.flatMap((t) => t.split(",")).map((t) => t.trim()).filter(Boolean) }),
  };
}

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
      const { values } = parse(rest, { all: { type: "boolean" }, status: { type: "string" }, milestone: { type: "string" }, ...projectFlag, ...jsonFlag, ...port }, 0, "slate ls [--all] [--status <column>] [--milestone <name>] [--project <project>] [--json]");
      return {
        name: "ls",
        all: values.all === true,
        ...strings(values, "status", "milestone", "project"),
        ...withJson(values),
        ...withPort(values),
      };
    }
    case "show": {
      const { values, positionals } = parse(rest, { ...jsonFlag, ...port }, [0, 1], "slate show [item] [--json]");
      return { name: "show", ...(positionals[0] ? { item: positionals[0] } : {}), ...withJson(values), ...withPort(values) };
    }
    case "search": {
      const usage = "slate search <text> [--all] [--all-projects | --project <project> | --workspace <workspace>] [--status <column>] [--milestone <m>] [--tag <t>] [--limit <n>] [--json]";
      const { values, positionals } = parse(
        rest,
        { all: { type: "boolean" }, "all-projects": { type: "boolean" }, workspace: { type: "string" }, status: { type: "string" }, milestone: { type: "string" }, tag: { type: "string" }, limit: { type: "string" }, ...projectFlag, ...jsonFlag, ...port },
        [1, 50],
        usage,
      );
      const query = positionals.join(" ").trim();
      if (!query) throw new UsageError(`usage: ${usage}`);
      const [scope, other] = ["project", "workspace", "all-projects"].filter((k) => values[k] !== undefined);
      if (other) throw new UsageError(`--${scope} and --${other} cannot be combined; usage: ${usage}`);
      return {
        name: "search",
        query,
        all: values.all === true,
        allProjects: values["all-projects"] === true,
        ...strings(values, "status", "milestone", "tag", "project", "workspace"),
        ...whole(values, "limit", 1, 500),
        ...withJson(values),
        ...withPort(values),
      };
    }
    case "edit": {
      const usage = "slate edit [item] [--title <t>] [--details <text> | --details-file <file>|-] [--milestone <m>|none] [--priority 0-3] [--tags a,b] [--expect <revision>]";
      const { values, positionals } = parse(rest, { title: { type: "string" }, milestone: { type: "string" }, expect: { type: "string" }, ...fieldOptions, ...port }, [0, 1], usage);
      const milestone = str(values.milestone)?.trim();
      if (milestone === "") throw new UsageError("the milestone cannot be empty; --milestone none takes it off");
      const changes = { ...strings(values, "title"), ...(milestone === undefined ? {} : { milestone: milestone === "none" ? null : milestone }), ...fields(values) };
      if (Object.keys(changes).length === 0) throw new UsageError(`nothing to change; usage: ${usage}`);
      return { name: "edit", ...(positionals[0] ? { item: positionals[0] } : {}), ...changes, ...whole(values, "expect", 1, Number.MAX_SAFE_INTEGER), ...withPort(values) };
    }
    case "tick":
    case "untick": {
      const usage = `slate ${command} [item] <point> [--under <heading>]${command === "tick" ? " | slate tick [item]" : ""}`;
      const { values, positionals } = parse(rest, { under: { type: "string" }, ...port }, [0, 2], usage);
      // Alone, a key or a number is the item, whose points are listed; anything else is a point of the branch's item.
      const alone = positionals.length === 1 && !/^([a-z]{2,5}-)?\d+$/i.test(positionals[0]!);
      const [item, point] = alone ? [undefined, positionals[0]] : positionals;
      if (point === undefined && (command === "untick" || values.under !== undefined)) throw new UsageError(`which point? usage: ${usage}`);
      return { name: "tick", ...(item ? { item } : {}), ...(point === undefined ? {} : { point }), ...strings(values, "under"), done: command === "tick", ...withPort(values) };
    }
    case "claim": {
      const { values, positionals } = parse(rest, { by: { type: "string" }, minutes: { type: "string" }, force: { type: "boolean" }, ...port }, [0, 1], "slate claim [item] [--minutes <n>] [--by <who>] [--force]");
      return { name: "claim", ...(positionals[0] ? { item: positionals[0] } : {}), ...strings(values, "by"), ...whole(values, "minutes", 1, 10_080), force: values.force === true, ...withPort(values) };
    }
    case "release": {
      const { values, positionals } = parse(rest, { by: { type: "string" }, force: { type: "boolean" }, ...port }, [0, 1], "slate release [item] [--by <who>] [--force]");
      return { name: "release", ...(positionals[0] ? { item: positionals[0] } : {}), ...strings(values, "by"), force: values.force === true, ...withPort(values) };
    }
    case "link":
    case "unlink": {
      const usage = `slate ${command} <item> ${LINK_WORDS.join("|")} <item>`;
      const { values, positionals } = parse(rest, port, 3, usage);
      const kind = oneOf(LINK_WORDS, positionals[1]!, "the link");
      return { name: "link", from: positionals[0]!, kind, to: positionals[2]!, remove: command === "unlink", ...withPort(values) };
    }
    case "ref": {
      const [action, ...more] = rest;
      const usage = `slate ref add [item] <target> [--type ${REF_TYPES.join("|")}] [--label <text>] | slate ref rm [item] <target> | slate ref show [item] <target> [--full]`;
      if (action !== "add" && action !== "rm" && action !== "show") throw new UsageError(`usage: ${usage}`);
      const { values, positionals } = parse(more, { ...(action === "add" ? { type: { type: "string" }, label: { type: "string" } } : {}), ...(action === "show" ? { full: { type: "boolean" } } : {}), ...port }, [1, 2], usage);
      const target = positionals.at(-1)!;
      const item = positionals.length === 2 ? { item: positionals[0]! } : {};
      if (action === "show") return { name: "ref-show", ...item, ref: target, full: values.full === true, ...withPort(values) };
      if (action === "rm") return { name: "ref-rm", ...item, ref: target, ...withPort(values) };
      return { name: "ref-add", ...item, target, ...(str(values.type) === undefined ? {} : { type: oneOf(REF_TYPES, str(values.type)!, "--type") }), ...strings(values, "label"), ...withPort(values) };
    }
    case "overview": {
      const { values } = parse(rest, { ...jsonFlag, ...port }, 0, "slate overview [--json]");
      return { name: "overview", ...withJson(values), ...withPort(values) };
    }
    case "stats": {
      const usage = "slate stats [--project <project> | --workspace <workspace> | --all-projects] [--json]";
      const { values } = parse(rest, { ...projectFlag, workspace: { type: "string" }, "all-projects": { type: "boolean" }, ...jsonFlag, ...port }, 0, usage);
      if ([values.project, values.workspace, values["all-projects"]].filter((v) => v !== undefined).length > 1) throw new UsageError(`--project, --workspace and --all-projects cannot be combined; usage: ${usage}`);
      return { name: "stats", ...strings(values, "project", "workspace"), ...(values["all-projects"] ? { allProjects: true } : {}), ...withJson(values), ...withPort(values) };
    }
    case "artifact":
      return parseArtifact(rest);
    case "mv": {
      const usage = "slate mv <item> <column> [--top | --after <item> | --before <item>]";
      const { values, positionals } = parse(rest, { ...placeFlags, ...port }, 2, usage);
      return { name: "mv", item: positionals[0]!, column: positionals[1]!, ...place(values, usage), ...withPort(values) };
    }
    case "rm": {
      const { values, positionals } = parse(rest, { ...yesFlag, ...port }, 1, "slate rm <item> [--yes]");
      return { name: "rm", item: positionals[0]!, yes: values.yes === true, ...withPort(values) };
    }
    case "touched": {
      const usage = "slate touched [item] | [--milestone <m>|none] [--project <project>] [--json]";
      const { values, positionals } = parse(rest, { milestone: { type: "string" }, ...projectFlag, ...jsonFlag, ...port }, [0, 1], usage);
      if (positionals[0] && (values.milestone !== undefined || values.project !== undefined)) throw new UsageError(`an item goes without --milestone and --project; usage: ${usage}`);
      return { name: "touched", ...(positionals[0] ? { item: positionals[0] } : {}), ...milestoneOf(values), ...strings(values, "project"), ...withJson(values), ...withPort(values) };
    }
    case "moves": {
      const usage = "slate moves [item] | [--since <date>] [--until <date>] [--project <project>] [--json]";
      const { values, positionals } = parse(rest, { since: { type: "string" }, until: { type: "string" }, ...projectFlag, ...jsonFlag, ...port }, [0, 1], usage);
      if (positionals[0] && ["since", "until", "project"].some((k) => values[k] !== undefined)) throw new UsageError(`an item goes without --since, --until and --project; usage: ${usage}`);
      return { name: "moves", ...(positionals[0] ? { item: positionals[0] } : {}), ...strings(values, "since", "until", "project"), ...withJson(values), ...withPort(values) };
    }
    case "columns":
      return parseColumns(rest);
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
      const { values } = parse(rest, { ...jsonFlag, ...port }, 0, "slate current [--json] [--port <n>]");
      return { name: "current", ...withJson(values), ...withPort(values) };
    }
    case "stop":
    case "restart":
    case "status":
    case "doctor":
    case "mcp": {
      const { values } = parse(rest, port, 0, `slate ${command} [--port <n>]`);
      return { name: command, ...withPort(values) };
    }
    case "connect": {
      const usage = "slate connect [--list | --dry-run | --yes] [--port <n>]";
      const { values } = parse(rest, { list: { type: "boolean" }, yes: { type: "boolean", short: "y" }, "dry-run": { type: "boolean" }, ...port }, 0, usage);
      if ([values.list, values.yes, values["dry-run"]].filter(Boolean).length > 1) throw new UsageError(`pass one of --list, --dry-run and --yes; usage: ${usage}`);
      return { name: "connect", list: values.list === true, yes: values.yes === true, dryRun: values["dry-run"] === true, ...withPort(values) };
    }
    case "next": {
      const { values } = parse(rest, { milestone: { type: "string" }, ...projectFlag, ...jsonFlag, ...port }, 0, "slate next [--milestone <name>|none] [--project <project>] [--json] [--port <n>]");
      const milestone = str(values.milestone)?.trim();
      if (milestone === "") throw new UsageError("the milestone cannot be empty; use --milestone none for items without one");
      return { name: "next", ...(milestone === undefined ? {} : { milestone: milestone === "none" ? null : milestone }), ...strings(values, "project"), ...withJson(values), ...withPort(values) };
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
      const addUsage = "slate project add <name> [--path <folder>] [--workspace <workspace>]";
      if (sub === "add") {
        const { values, positionals } = parse(more, { path: { type: "string" }, workspace: { type: "string" }, ...port }, 1, addUsage);
        // An empty --path is a script's unset variable, not "no repository".
        if (values.path === "") throw new UsageError(`--path needs a folder; usage: ${addUsage}`);
        return {
          name: "project-add",
          project: positionals[0]!,
          ...(str(values.path) ? { path: str(values.path)! } : {}),
          ...(str(values.workspace) ? { workspace: str(values.workspace)! } : {}),
          ...withPort(values),
        };
      }
      const pinUsage = "slate project pin [<project>] [--at <n>]";
      if (sub === "pin") {
        const { values, positionals } = parse(more, { at: { type: "string" }, ...port }, [0, 1], pinUsage);
        const at = str(values.at);
        if (values.at !== undefined && !/^[1-9]\d{0,5}$/.test(at ?? "")) throw new UsageError(`--at is a place in the list, from 1; usage: ${pinUsage}`);
        return { name: "project-pin", ...(positionals[0] ? { project: positionals[0] } : {}), ...(at ? { at: Number(at) } : {}), ...withPort(values) };
      }
      if (sub === "unpin") {
        const { values, positionals } = parse(more, { ...port }, [0, 1], "slate project unpin [<project>]");
        return { name: "project-unpin", ...(positionals[0] ? { project: positionals[0] } : {}), ...withPort(values) };
      }
      if (sub === "pins") {
        const { values } = parse(more, { ...jsonFlag, ...port }, 0, "slate project pins [--json]");
        return { name: "project-pins", ...withJson(values), ...withPort(values) };
      }
      if (sub === "ls") {
        const { values } = parse(more, { workspace: { type: "string" }, archived: { type: "boolean" }, ...jsonFlag, ...port }, 0, PROJECT_USAGE.ls);
        return { name: "project-ls", ...strings(values, "workspace"), archived: values.archived === true, ...withJson(values), ...withPort(values) };
      }
      if (sub === "show") {
        const { values, positionals } = parse(more, { ...jsonFlag, ...port }, [0, 1], PROJECT_USAGE.show);
        return { name: "project-show", ...(positionals[0] ? { project: positionals[0] } : {}), ...withJson(values), ...withPort(values) };
      }
      if (sub === "set") return parseProjectSet(more);
      if (sub === "archive" || sub === "unarchive") {
        const { values, positionals } = parse(more, port, [0, 1], `slate project ${sub} [<project>]`);
        return { name: "project-archive", ...(positionals[0] ? { project: positionals[0] } : {}), archived: sub === "archive", ...withPort(values) };
      }
      if (sub === "rm") {
        const { values, positionals } = parse(more, { ...yesFlag, ...port }, 1, PROJECT_USAGE.rm);
        return { name: "project-rm", project: positionals[0]!, yes: values.yes === true, ...withPort(values) };
      }
      if (sub !== "path") throw new UsageError(`usage: ${[addUsage, usage, pinUsage, "slate project unpin [<project>]", "slate project pins", ...Object.values(PROJECT_USAGE)].join("\n       ")}`);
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
      if (sub === "ls") {
        const { values } = parse(more, { ...jsonFlag, ...port }, 0, "slate ws ls [--json]");
        return { name: "ws-ls", ...withJson(values), ...withPort(values) };
      }
      if (sub === "rename") {
        const { values, positionals } = parse(more, port, 2, "slate ws rename <workspace> <name>");
        return { name: "ws-rename", workspace: positionals[0]!, to: positionals[1]!, ...withPort(values) };
      }
      if (sub === "rm") {
        const { values, positionals } = parse(more, { ...yesFlag, ...port }, 1, "slate ws rm <workspace> [--yes]");
        return { name: "ws-rm", workspace: positionals[0]!, yes: values.yes === true, ...withPort(values) };
      }
      if (sub === "export") {
        const { values, positionals } = parse(more, { output: { type: "string", short: "o" }, ...port }, 1, "slate ws export <workspace> [-o <file>]");
        return { name: "ws-export", workspace: positionals[0]!, ...strings(values, "output"), ...withPort(values) };
      }
      throw new UsageError("usage: slate ws ls | slate ws add <name> <path> | slate ws scan <name> [--register] | slate ws path <workspace> [<folder>] | slate ws rename <workspace> <name> | slate ws export <workspace> [-o <file>] | slate ws rm <workspace>");
    }
    case "scan": {
      const [sub, ...more] = rest;
      if (sub !== "todos") throw new UsageError("usage: slate scan todos [--add]");
      const { values } = parse(more, { add: { type: "boolean" }, ...projectFlag, ...port }, 0, "slate scan todos [--add] [--project <project>]");
      return { name: "scan-todos", add: values.add === true, ...strings(values, "project"), ...withPort(values) };
    }
    case "add": {
      const usage = 'slate add "title" [--details <text> | --details-file <file>|-] [--status <key>] [--milestone <name>] [--priority 0-3] [--tags a,b] [--blocked-by <item>]... [--top | --after <item> | --before <item>] [--project <project>] | slate add --from <file.json>|-';
      const { values, positionals } = parse(
        rest,
        { from: { type: "string" }, ...placeFlags, status: { type: "string" }, milestone: { type: "string" }, "blocked-by": { type: "string", multiple: true }, ...fieldOptions, ...projectFlag, ...port },
        [0, 1],
        usage,
      );
      if (values.from !== undefined) {
        // Each item in the file says these of itself.
        const odd = Object.keys(values).find((k) => !["from", "project", "port"].includes(k));
        if (odd || positionals.length > 0) throw new UsageError(`--from takes no ${odd ? `--${odd}` : "title"}: the file says it of each item; usage: ${usage}`);
        return { name: "add-many", file: strings(values, "from").from!, ...strings(values, "project"), ...withPort(values) };
      }
      if (positionals.length === 0) throw new UsageError(`usage: ${usage}`);
      const title = positionals[0]!.trim();
      if (!title) throw new UsageError("the item title cannot be empty");
      return {
        name: "add",
        title,
        ...(str(values.status) ? { status: str(values.status)! } : {}),
        ...(str(values.milestone) ? { milestone: str(values.milestone)! } : {}),
        blockedBy: (values["blocked-by"] as string[] | undefined) ?? [],
        ...fields(values),
        ...place(values, usage),
        ...strings(values, "project"),
        ...withPort(values),
      };
    }
    case "issue": {
      const { details, "details-file": detailsFile } = fieldOptions;
      const { values, positionals } = parse(
        rest,
        { details, "details-file": detailsFile, fingerprint: { type: "string" }, by: { type: "string" }, ...projectFlag, ...port },
        1,
        'slate issue "title" [--details <text> | --details-file <file>|-] [--project <project or path>] [--by <who>] [--fingerprint <id>]',
      );
      const title = positionals[0]!.trim();
      if (!title) throw new UsageError("the issue title cannot be empty");
      // `slate issue ls` meant the inbox: as a title it would file a report that says nothing.
      if (title === "list" || (ISSUES_ACTIONS as readonly string[]).includes(title)) throw new UsageError(`slate issue files a report titled '${title}'; for the inbox: ${ISSUES_USAGE[title === "list" ? "ls" : (title as IssuesAction)]}`);
      return { name: "issue", title, ...fields(values), ...strings(values, "fingerprint", "by", "project"), ...withPort(values) };
    }
    case "issues":
      return parseIssues(rest);
    case "thread":
      return parseThread(rest);
    case "review":
      return parseReview(rest);
    case "wait":
      return parseWait(rest);
    case "questions": {
      const { values } = parse(rest, { workspace: { type: "string" }, ...projectFlag, ...jsonFlag, ...port }, 0, "slate questions [--workspace <workspace>] [--project <project>] [--json]");
      return { name: "questions", ...strings(values, "workspace", "project"), ...withJson(values), ...withPort(values) };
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
        { ...projectFlag, "dry-run": { type: "boolean" }, prune: { type: "boolean" }, force: { type: "boolean" }, ...port },
        1,
        "slate import <file> [--project <project>] [--dry-run] [--prune] [--force]",
      );
      return {
        name: "import",
        file: positionals[0]!,
        ...strings(values, "project"),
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

const PROJECT_USAGE = {
  ls: "slate project ls [--workspace <workspace>] [--archived] [--json]",
  show: "slate project show [<project>] [--json]",
  set: "slate project set [<project>] [--name <name>] [--key <key>] [--description <text>] [--milestone <m>]...|none [--remap <old>=<new>|none]... [--roadmap-file <path>|none] [--arch-auto on|off] [--git-moves on|off] [--cdns on|off]",
  archive: "slate project archive|unarchive [<project>]",
  rm: "slate project rm <project> [--yes]",
};

function parseProjectSet(args: string[]): Command {
  const usage = PROJECT_USAGE.set;
  const text = { type: "string" } as const;
  const many = { type: "string", multiple: true } as const;
  const { values, positionals } = parse(args, { name: text, key: text, description: text, milestone: many, remap: many, "roadmap-file": text, "arch-auto": text, "git-moves": text, cdns: text, ...port }, [0, 1], usage);
  const onOff = (flag: string) => (str(values[flag]) === undefined ? undefined : oneOf(["on", "off"], str(values[flag])!, `--${flag}`) === "on");
  const milestones = (values.milestone as string[] | undefined)?.map((m) => m.trim());
  if (milestones?.includes("")) throw new UsageError("the milestone cannot be empty; --milestone none leaves the project without any");
  if (milestones && milestones.length > 1 && milestones.includes("none")) throw new UsageError(`--milestone none goes alone; usage: ${usage}`);
  const remap = Object.entries(remaps(values, usage)).map(([old, to]) => [old, to === "none" ? null : to] as const);
  if (remap.length > 0 && !milestones) throw new UsageError(`--remap goes with --milestone, the whole new list; usage: ${usage}`);
  const file = strings(values, "roadmap-file")["roadmap-file"];
  const flags = { archAuto: onOff("arch-auto"), gitTransitions: onOff("git-moves"), artifactCdns: onOff("cdns") };
  const settings: ProjectSettings = {
    ...strings(values, "name", "key"),
    ...(str(values.description) === undefined ? {} : { description: str(values.description)! }),
    ...(milestones ? { milestones: milestones[0] === "none" ? [] : milestones } : {}),
    ...(remap.length > 0 ? { remap: Object.fromEntries(remap) } : {}),
    ...(file === undefined ? {} : { roadmapFile: file === "none" ? null : file }),
    ...Object.fromEntries(Object.entries(flags).filter(([, on]) => on !== undefined)),
  };
  if (Object.keys(settings).length === 0) throw new UsageError(`nothing to change; usage: ${usage}`);
  return { name: "project-set", ...(positionals[0] ? { project: positionals[0] } : {}), settings, ...withPort(values) };
}

const COLUMNS_USAGE = {
  show: "slate columns [--project <project> | --workspace <workspace>] [--json]",
  set: "slate columns set <file.json>|- [--project <project> | --workspace <workspace>] [--remap <old>=<new>]...",
  reset: "slate columns reset [--project <project>] [--remap <old>=<new>]...",
};

function parseColumns(args: string[]): Command {
  const [action, ...rest] = args;
  const text = { type: "string" } as const;
  const remap = { remap: { type: "string", multiple: true } } as const;
  const one = (values: Record<string, unknown>, usage: string) => {
    if (values.project !== undefined && values.workspace !== undefined) throw new UsageError(`--project and --workspace cannot be combined; usage: ${usage}`);
    return strings(values, "project", "workspace");
  };
  if (action === "set") {
    const { values, positionals } = parse(rest, { ...remap, workspace: text, ...projectFlag, ...port }, 1, COLUMNS_USAGE.set);
    return { name: "columns-set", file: positionals[0]!, ...one(values, COLUMNS_USAGE.set), remap: remaps(values, COLUMNS_USAGE.set), ...withPort(values) };
  }
  if (action === "reset") {
    const { values } = parse(rest, { ...remap, ...projectFlag, ...port }, 0, COLUMNS_USAGE.reset);
    return { name: "columns-reset", ...strings(values, "project"), remap: remaps(values, COLUMNS_USAGE.reset), ...withPort(values) };
  }
  const { values } = parse(args, { workspace: text, ...projectFlag, ...jsonFlag, ...port }, 0, Object.values(COLUMNS_USAGE).join("\n       "));
  return { name: "columns", ...one(values, COLUMNS_USAGE.show), ...withJson(values), ...withPort(values) };
}

const THREAD_USAGE = {
  show: "slate thread [item | --project <project>] [--json]",
  note: "slate thread note [item | --project <project>] <text>|- [--by <who>]",
  ask: "slate thread ask [item | --project <project>] <text>|- [--agent] [--by <who>]",
  handoff: "slate thread handoff [item] --done <text> --left <text> [--watch-out <text>] [--branch <name>] [--commit <sha>] [--by <who>]",
  resolve: "slate thread resolve <question> [<answer>|-] [--by <who>]",
  rm: "slate thread rm <message>",
};

function parseThread(args: string[]): Command {
  const text = { type: "string" } as const;
  const [action, ...rest] = args;
  switch (action) {
    case "note":
    case "ask": {
      const { values, positionals } = parse(rest, { ...(action === "ask" ? { agent: { type: "boolean" } } : {}), by: text, ...projectFlag, ...port }, [1, 2], THREAD_USAGE[action]);
      if (values.project !== undefined && positionals.length === 2) throw new UsageError(`a message is on an item or on the project, not both; usage: ${THREAD_USAGE[action]}`);
      const words = positionals.at(-1)!;
      // Alone, a key or a number is an item whose text was forgotten, not a message that says "42".
      if (words.trim() === "" || (values.project === undefined && positionals.length === 1 && /^([a-z]{2,5}-)?\d+$/i.test(words.trim()))) throw new UsageError(`no text given; usage: ${THREAD_USAGE[action]}`);
      return {
        name: "thread-post",
        kind: action === "ask" ? "question" : "note",
        ...(positionals.length === 2 ? { item: positionals[0]! } : {}),
        text: words,
        ...(action === "ask" ? { to: values.agent ? ("agent" as const) : ("user" as const) } : {}),
        ...strings(values, "by", "project"),
        ...withPort(values),
      };
    }
    case "handoff": {
      const { values, positionals } = parse(rest, { done: text, left: text, "watch-out": text, branch: text, commit: text, by: text, ...port }, [0, 1], THREAD_USAGE.handoff);
      const { "watch-out": watchOut, ...given } = strings(values, "done", "left", "watch-out", "branch", "commit", "by");
      if (!given.done || !given.left) throw new UsageError(`a handoff says what is done and what is left; usage: ${THREAD_USAGE.handoff}`);
      return { name: "thread-post", kind: "handoff", ...(positionals[0] ? { item: positionals[0] } : {}), ...given, ...(watchOut ? { watchOut } : {}), ...withPort(values) };
    }
    case "resolve": {
      const { values, positionals } = parse(rest, { by: text, ...port }, [1, 2], THREAD_USAGE.resolve);
      if (positionals[1]?.trim() === "") throw new UsageError(`the answer cannot be empty; leave it out to resolve without one; usage: ${THREAD_USAGE.resolve}`);
      return { name: "thread-resolve", message: positionals[0]!, ...(positionals[1] === undefined ? {} : { answer: positionals[1] }), ...strings(values, "by"), ...withPort(values) };
    }
    case "rm": {
      const { values, positionals } = parse(rest, port, 1, THREAD_USAGE.rm);
      return { name: "thread-rm", message: positionals[0]!, ...withPort(values) };
    }
    default: {
      const { values, positionals } = parse(args, { ...projectFlag, ...jsonFlag, ...port }, [0, 1], Object.values(THREAD_USAGE).join("\n       "));
      if (values.project !== undefined && positionals.length > 0) throw new UsageError(`an item's thread or the project's messages, not both; usage: ${THREAD_USAGE.show}`);
      return { name: "thread", ...(positionals[0] ? { item: positionals[0] } : {}), ...strings(values, "project"), ...withJson(values), ...withPort(values) };
    }
  }
}

const WAIT_USAGE = {
  wait: "slate wait [item] [--for <handoff,question,answer,review>] [--after <n>] [--as <who>] [--minutes <n>] [--json]",
  allow: "slate wait allow [item] [--wakes <n>]",
  off: "slate wait off [item]",
};
const ARRIVES = ["handoff", "question", "answer", "review"] as const;

function parseWait(args: string[]): Command {
  const text = { type: "string" } as const;
  const [action, ...rest] = args;
  const whole = (value: string | undefined, name: string, min: number, max: number) => {
    if (value === undefined) return undefined;
    if (!/^\d{1,15}$/.test(value.trim()) || Number(value) < min || Number(value) > max) throw new UsageError(`--${name} is a whole number from ${min}${max < Number.MAX_SAFE_INTEGER ? ` to ${max}` : ""}, not '${value}'`);
    return Number(value);
  };
  if (action === "allow" || action === "off") {
    const { values, positionals } = parse(rest, { ...(action === "allow" ? { wakes: text } : {}), ...port }, [0, 1], WAIT_USAGE[action]);
    return { name: "wait-allow", ...(positionals[0] ? { item: positionals[0] } : {}), wakes: action === "off" ? 0 : (whole(str(values.wakes), "wakes", 1, 50) ?? 6), ...withPort(values) };
  }
  const { values, positionals } = parse(args, { for: text, after: text, as: text, minutes: text, ...jsonFlag, ...port }, [0, 1], Object.values(WAIT_USAGE).join("\n       "));
  const { for: named, after, minutes, as } = strings(values, "for", "after", "as", "minutes");
  const kinds = named?.split(",").map((k) => k.trim().toLowerCase());
  const odd = kinds?.find((k) => !(ARRIVES as readonly string[]).includes(k));
  if (odd !== undefined) throw new UsageError(`cannot wait for '${odd}'; --for takes ${ARRIVES.join(", ")}`);
  const from = whole(after, "after", 0, Number.MAX_SAFE_INTEGER);
  const time = whole(minutes, "minutes", 1, 1440);
  return {
    name: "wait",
    ...(positionals[0] ? { item: positionals[0] } : {}),
    ...(kinds ? { kinds: [...new Set(kinds)] as WaitOptions["kinds"] & {} } : {}),
    ...(from === undefined ? {} : { after: from }),
    ...(as ? { as } : {}),
    ...(time === undefined ? {} : { minutes: time }),
    ...withJson(values),
    ...withPort(values),
  };
}

const REVIEW_USAGE = {
  ls: "slate review [item] [--all] [--as <your review>] [--json]",
  show: "slate review show <review> [--all] [--as <your review>] [--json]",
  start: "slate review start [item] [--pr <number or url>] [--commit <sha>] [--branch <name>] [--by <who>]",
  file: "slate review file [<review> | <item>] --clear | --changes [--summary <text>|-] [--finding '<high|medium|low> [<file>[:<line>]] - <what goes wrong>']... [--findings <file.json>|-] [--pr <pr>] [--commit <sha>] [--branch <name>] [--by <who>]",
  fixed: "slate review fixed <finding>... [--commit <sha>] [--reason <text>] [--by <who>]",
  declined: "slate review declined <finding>... --reason <text> [--by <who>]",
  duplicate: "slate review duplicate <finding>... --of <finding> [--reason <text>] [--by <who>]",
  reopen: "slate review reopen <finding>... [--by <who>]",
  rm: "slate review rm <review>",
};
const SETTLES = { fixed: "fixed", declined: "declined", duplicate: "duplicate", reopen: "open" } as const;
const REVIEW_REF = /^([a-z]{2,5}-)?r\d{1,9}$/i;
const MANY = Number.MAX_SAFE_INTEGER;

/** `high src/a.ts:12 - Loses the last row`; the file is optional, and so is its line. */
function findingOf(given: string): FindingInput {
  const m = /^\s*(high|medium|low)(?:\s+(\S.*?))??\s+-\s+(\S[\s\S]*)$/i.exec(given);
  if (!m) throw new UsageError(`a finding is '<high|medium|low> [<file>[:<line>]] - <what goes wrong>', not '${given}'`);
  const at = /^(.+):(\d+)$/.exec(m[2] ?? "");
  return { severity: m[1]!.toLowerCase(), ...(m[2] ? { file: at?.[1] ?? m[2] } : {}), ...(at ? { line: Number(at[2]) } : {}), text: m[3]! };
}

function parseReview(args: string[]): Command {
  const text = { type: "string" } as const;
  const flag = { type: "boolean" } as const;
  const [action, ...rest] = args;
  const about = { pr: text, commit: text, branch: text, by: text };
  const reading = (values: Record<string, unknown>) => ({ ...(values.all ? { all: true as const } : {}), ...strings(values, "as"), ...withJson(values), ...withPort(values) });
  switch (action) {
    case "show": {
      const { values, positionals } = parse(rest, { all: flag, as: text, ...jsonFlag, ...port }, 1, REVIEW_USAGE.show);
      return { name: "review-show", review: positionals[0]!, ...reading(values) };
    }
    case "start": {
      const { values, positionals } = parse(rest, { ...about, ...port }, [0, 1], REVIEW_USAGE.start);
      return { name: "review-start", ...(positionals[0] ? { item: positionals[0] } : {}), ...strings(values, "pr", "commit", "branch", "by"), ...withPort(values) };
    }
    case "file": {
      const { values, positionals } = parse(rest, { ...about, clear: flag, changes: flag, summary: text, finding: { type: "string", multiple: true }, findings: text, ...port }, [0, 1], REVIEW_USAGE.file);
      if (values.clear === values.changes) throw new UsageError(`say --clear or --changes; usage: ${REVIEW_USAGE.file}`);
      const { summary, findings: findingsFile, ...given } = strings(values, "pr", "commit", "branch", "by", "summary", "findings");
      if (summary === "-" && findingsFile === "-") throw new UsageError("only one of --summary and --findings can read stdin");
      const [ref] = positionals;
      const review = ref !== undefined && REVIEW_REF.test(ref.trim()) ? { review: ref } : ref === undefined ? {} : { item: ref };
      if ("review" in review && Object.keys(given).length > 0) throw new UsageError(`a review that was started has its commit and reviewer; leave out ${Object.keys(given).map((k) => `--${k}`).join(", ")}`);
      const findings = ((values.finding as string[] | undefined) ?? []).map(findingOf);
      return { name: "review-file", ...review, verdict: values.clear ? "clear" : "changes", ...(summary ? { summary } : {}), findings, ...(findingsFile ? { findingsFile } : {}), ...given, ...withPort(values) };
    }
    case "fixed":
    case "declined":
    case "duplicate":
    case "reopen": {
      const own: Options = { fixed: { commit: text, reason: text }, declined: { reason: text }, duplicate: { of: text, reason: text }, reopen: {} }[action];
      const { values, positionals } = parse(rest, { ...own, by: text, ...port }, [1, MANY], REVIEW_USAGE[action]);
      const given = strings(values, "commit", "reason", "of", "by");
      if (action === "declined" && !given.reason) throw new UsageError(`a finding is declined with a reason; usage: ${REVIEW_USAGE.declined}`);
      if (action === "duplicate" && !given.of) throw new UsageError(`say which finding it repeats; usage: ${REVIEW_USAGE.duplicate}`);
      return { name: "review-settle", findings: positionals, state: SETTLES[action], ...given, ...withPort(values) };
    }
    case "rm": {
      const { values, positionals } = parse(rest, port, 1, REVIEW_USAGE.rm);
      return { name: "review-rm", review: positionals[0]!, ...withPort(values) };
    }
    default: {
      const { values, positionals } = parse(args, { all: flag, as: text, ...jsonFlag, ...port }, [0, 1], Object.values(REVIEW_USAGE).join("\n       "));
      return { name: "review", ...(positionals[0] ? { item: positionals[0] } : {}), ...reading(values) };
    }
  }
}

const ISSUES_ACTIONS = ["ls", "show", "accept", "duplicate", "dismiss", "reopen"] as const;
type IssuesAction = (typeof ISSUES_ACTIONS)[number];
const ISSUES_USAGE: Record<IssuesAction, string> = {
  ls: "slate issues [ls] [--closed | --all] [--project <project or path>] [--json]",
  show: "slate issues show <issue> [--json]",
  accept: "slate issues accept <issue> [--status <column>] [--top | --after <item> | --before <item>] [--json]",
  duplicate: "slate issues duplicate <issue> <item> [--json]",
  dismiss: "slate issues dismiss <issue>... | --reporter <who> [--project <project or path>] [--json]",
  reopen: "slate issues reopen <issue>... [--json]",
};

function parseIssues(args: string[]): Command {
  const flag = { type: "boolean" } as const;
  const text = { type: "string" } as const;
  // `slate issues --all` lists, as `slate issues` does.
  const [action, rest] = args[0] === undefined || args[0].startsWith("-") ? ["ls", args] : [args[0], args.slice(1)];
  switch (action) {
    case "ls":
    case "list": {
      const { values } = parse(rest, { closed: flag, all: flag, ...projectFlag, ...jsonFlag, ...port }, 0, ISSUES_USAGE.ls);
      if (values.closed && values.all) throw new UsageError(`--closed and --all cannot be combined; usage: ${ISSUES_USAGE.ls}`);
      return { name: "issues-ls", state: values.all ? "all" : values.closed ? "closed" : "open", ...strings(values, "project"), ...withJson(values), ...withPort(values) };
    }
    case "show": {
      const { values, positionals } = parse(rest, { ...jsonFlag, ...port }, 1, ISSUES_USAGE.show);
      return { name: "issues-show", issue: positionals[0]!, ...withJson(values), ...withPort(values) };
    }
    case "accept": {
      const { values, positionals } = parse(rest, { status: text, top: flag, after: text, before: text, ...jsonFlag, ...port }, 1, ISSUES_USAGE.accept);
      if (["top", "after", "before"].filter((k) => values[k] !== undefined).length > 1) throw new UsageError(`pass one of --top, --after or --before; usage: ${ISSUES_USAGE.accept}`);
      return { name: "issues-decide", action, issue: positionals[0]!, ...strings(values, "status", "after", "before"), ...(values.top ? { top: true } : {}), ...withJson(values), ...withPort(values) };
    }
    case "duplicate": {
      const { values, positionals } = parse(rest, { ...jsonFlag, ...port }, 2, ISSUES_USAGE.duplicate);
      return { name: "issues-decide", action, issue: positionals[0]!, item: positionals[1]!, ...withJson(values), ...withPort(values) };
    }
    case "dismiss":
    case "reopen": {
      const { values, positionals } = parse(rest, { ...(action === "dismiss" ? { reporter: text, ...projectFlag } : {}), ...jsonFlag, ...port }, [0, MANY], ISSUES_USAGE[action]);
      const whose = strings(values, "reporter", "project");
      if ((positionals.length > 0) === (whose.reporter !== undefined)) throw new UsageError(`usage: ${ISSUES_USAGE[action]}`);
      if (whose.project !== undefined && whose.reporter === undefined) throw new UsageError(`--project goes with --reporter; usage: ${ISSUES_USAGE[action]}`);
      if (positionals.length !== 1) return { name: "issues-decide-many", action, ...(positionals.length ? { issues: positionals } : {}), ...whose, ...withJson(values), ...withPort(values) };
      return { name: "issues-decide", action, issue: positionals[0]!, ...withJson(values), ...withPort(values) };
    }
    default:
      throw new UsageError(`usage: ${Object.values(ISSUES_USAGE).join("\n       ")}\n       to file one: slate issue "title"`);
  }
}

const ARTIFACT_USAGE = {
  ls: "slate artifact ls [--item <item>] [--project <project>] | [--personal] [--json]",
  show: "slate artifact show <artifact> [--revision <n>] [--json]",
  export: "slate artifact export <artifact> [-o <file or folder>] [--pdf | --kit] [--chosen] [--revision <n>] [--force]",
  create: `slate artifact create "title" <file>|- [--kind ${KINDS.join("|")}] [--note <text>] [--item <item>] [--project <project>] | [--personal]`,
  update: "slate artifact update <artifact> [<file>|- [--kind <kind>] | --edits <file>|- | --ops <file>|-] [--title <t>] [--item <item>|none] [--note <text>] [--expect <revision>]",
  guide: `slate artifact guide ${KINDS.join("|")}`,
  revisions: "slate artifact revisions <artifact> [--json]",
  restore: "slate artifact restore <artifact> <revision>",
  mv: "slate artifact mv <artifact> <project> [--item <item>] | --personal",
  rm: "slate artifact rm <artifact> [--yes]",
  focus: "slate artifact focus [--json]",
};

/** The personal space is a project of its own: no other, and no item of one, goes with it. */
function notPersonal(values: Record<string, unknown>, usage: string): void {
  for (const name of ["item", "project"]) if (values[name] !== undefined && values.personal) throw new UsageError(`--${name} and --personal cannot be combined; usage: ${usage}`);
}

function parseArtifact([action, ...args]: string[]): Command {
  const text = { type: "string" } as const;
  switch (action) {
    case "ls": {
      const { values } = parse(args, { item: text, personal: { type: "boolean" }, ...projectFlag, ...jsonFlag, ...port }, 0, ARTIFACT_USAGE.ls);
      notPersonal(values, ARTIFACT_USAGE.ls);
      return { name: "artifact-ls", ...strings(values, "item", "project"), personal: values.personal === true, ...withJson(values), ...withPort(values) };
    }
    case "show": {
      const { values, positionals } = parse(args, { revision: text, ...jsonFlag, ...port }, 1, ARTIFACT_USAGE.show);
      return { name: "artifact-show", artifact: positionals[0]!, ...whole(values, "revision", 1, Number.MAX_SAFE_INTEGER), ...withJson(values), ...withPort(values) };
    }
    case "export": {
      const usage = ARTIFACT_USAGE.export;
      const flag = { type: "boolean" } as const;
      const { values, positionals } = parse(args, { output: { type: "string", short: "o" }, pdf: flag, kit: flag, chosen: flag, revision: text, force: flag, ...port }, 1, usage);
      const pdf = values.pdf === true || /\.pdf$/i.test(str(values.output) ?? "");
      if (values.kit && pdf) throw new UsageError(`a design's kit is a zip, not a PDF: pass one of --pdf and --kit; usage: ${usage}`);
      if (values.chosen && !pdf && !values.kit) throw new UsageError(`--chosen is for a design's PDF or kit; usage: ${usage}`);
      return { name: "artifact-export", artifact: positionals[0]!, ...strings(values, "output"), pdf, ...(values.kit ? { kit: true } : {}), chosen: values.chosen === true, ...whole(values, "revision", 1, Number.MAX_SAFE_INTEGER), force: values.force === true, ...withPort(values) };
    }
    case "create": {
      const { values, positionals } = parse(args, { kind: text, item: text, personal: { type: "boolean" }, note: text, ...projectFlag, ...port }, 2, ARTIFACT_USAGE.create);
      const title = positionals[0]!.trim();
      if (!title) throw new UsageError("the artifact's title cannot be empty");
      notPersonal(values, ARTIFACT_USAGE.create);
      return {
        name: "artifact-create",
        title,
        file: positionals[1]!,
        ...(str(values.kind) === undefined ? {} : { kind: oneOf(KINDS, str(values.kind)!, "--kind") }),
        ...strings(values, "item", "note", "project"),
        personal: values.personal === true,
        ...withPort(values),
      };
    }
    case "update": {
      const usage = ARTIFACT_USAGE.update;
      const { values, positionals } = parse(args, { kind: text, edits: text, ops: text, title: text, item: text, note: text, expect: text, ...port }, [1, 2], usage);
      const { item } = strings(values, "item");
      const changes = {
        ...(positionals[1] === undefined ? {} : { file: positionals[1] }),
        ...strings(values, "edits", "ops", "title"),
        ...(item ? { item: item === "none" ? null : item } : {}),
      };
      if (["file", "edits", "ops"].filter((k) => k in changes).length > 1) throw new UsageError(`pass one of a file, --edits or --ops; usage: ${usage}`);
      const kind = str(values.kind) === undefined ? {} : { kind: oneOf(KINDS, str(values.kind)!, "--kind") };
      if ("kind" in kind && !("file" in changes)) throw new UsageError(`--kind needs the whole new content, written for that kind: a file or -; usage: ${usage}`);
      if (Object.keys(changes).length === 0) throw new UsageError(`nothing to change; usage: ${usage}`);
      return { name: "artifact-update", artifact: positionals[0]!, ...changes, ...kind, ...strings(values, "note"), ...whole(values, "expect", 1, Number.MAX_SAFE_INTEGER), ...withPort(values) };
    }
    case "guide": {
      const { positionals } = parse(args, {}, 1, ARTIFACT_USAGE.guide);
      return { name: "artifact-guide", kind: oneOf(KINDS, positionals[0]!, "the kind") };
    }
    case "revisions": {
      const { values, positionals } = parse(args, { ...jsonFlag, ...port }, 1, ARTIFACT_USAGE.revisions);
      return { name: "artifact-revisions", artifact: positionals[0]!, ...withJson(values), ...withPort(values) };
    }
    case "restore": {
      const { values, positionals } = parse(args, port, 2, ARTIFACT_USAGE.restore);
      if (!/^[1-9]\d{0,14}$/.test(positionals[1]!)) throw new UsageError(`the revision is a number from slate artifact revisions, not '${positionals[1]}'; usage: ${ARTIFACT_USAGE.restore}`);
      return { name: "artifact-restore", artifact: positionals[0]!, revision: Number(positionals[1]), ...withPort(values) };
    }
    case "mv": {
      const { values, positionals } = parse(args, { personal: { type: "boolean" }, item: text, ...port }, [1, 2], ARTIFACT_USAGE.mv);
      if ((positionals[1] === undefined) === (values.personal !== true)) throw new UsageError(`say where to: a project, or --personal; usage: ${ARTIFACT_USAGE.mv}`);
      notPersonal(values, ARTIFACT_USAGE.mv);
      return { name: "artifact-mv", artifact: positionals[0]!, ...(positionals[1] ? { project: positionals[1] } : {}), personal: values.personal === true, ...strings(values, "item"), ...withPort(values) };
    }
    case "rm": {
      const { values, positionals } = parse(args, { ...yesFlag, ...port }, 1, ARTIFACT_USAGE.rm);
      return { name: "artifact-rm", artifact: positionals[0]!, yes: values.yes === true, ...withPort(values) };
    }
    case "focus": {
      const { values } = parse(args, { ...jsonFlag, ...port }, 0, ARTIFACT_USAGE.focus);
      return { name: "artifact-focus", ...withJson(values), ...withPort(values) };
    }
    default:
      throw new UsageError(`usage: ${Object.values(ARTIFACT_USAGE).join("\n       ")}`);
  }
}
