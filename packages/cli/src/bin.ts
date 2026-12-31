#!/usr/bin/env node
import { type Command, UsageError, parseCommand } from "./args.js";
import { tellOfUpdate } from "./update-notice.js";
import { VERSION } from "./version.js";

const USAGE = `slate ${VERSION}

Usage:
  slate                              start in the foreground and open the browser
  slate start [--daemon|--service]   start (detached with --daemon; --service is for the init system)
  slate stop | restart | status      control the running server or service
  slate service install [--port <n>] register a user service that starts at login (launchd / systemd --user)
  slate service uninstall|start|stop|restart|status
  slate upgrade [--check]            back up, install the latest version, migrate, restart
  slate doctor                       check database, schema, lock, service unit, port, project paths
  slate connect [--list|--dry-run|--yes] [--port <n>]
                                     register slate mcp with the coding agents on this machine; shows what it
                                     will change and asks first (--yes does not ask, --dry-run only shows,
                                     --list says which agents are connected)
  slate mcp                          stdio MCP server the agents run; starts the server if needed
  slate project add <name> [--path <folder>] [--workspace <workspace>]
                                     create a project; without --path it has no repository (a trip, hiring) and
                                     goes in --workspace, else the workspace this directory is in, else the only one
  slate project path <project> [<folder>]
                                     the project's repository moved, or it has one now: point it at <folder>
                                     (default: here)
  slate project pin [<project>] [--at <n>]
                                     keep a project (default: this directory's) in the sidebar's Pinned list, at the
                                     end or at place <n>; again with --at moves it
  slate project unpin [<project>]    take it out of the list
  slate project pins                 the pinned projects in order, with what is in motion and the open issues
  slate project ls [--workspace <workspace>] [--archived]
  slate project show [<project>]     its folder, settings, milestones and columns
  slate project set [<project>] [--name <name>] [--key <key>] [--description <text>]
                    [--milestone <m>]...|none [--remap <old>=<new>|none]... [--roadmap-file <path>|none]
                    [--arch-auto on|off] [--git-moves on|off] [--cdns on|off]
                                     change only what is given; --milestone, once for each, is the whole list in
                                     order, and --remap says where the items of one taken out go
  slate project archive|unarchive [<project>]
  slate project rm <project> [--yes] delete it with its items for good; the files stay
  slate ws ls                        the workspaces, their folders and how many projects each has
  slate ws add <name> <path>         create a workspace
  slate ws rename <workspace> <name>
  slate ws export <workspace> [-o <file>]
                                     all its projects in one markdown text
  slate ws rm <workspace> [--yes]    delete it with its projects and their items for good; the files stay
  slate ws path <workspace> [<folder>]
                                     the workspace's folder moved: point it at <folder> (default: here); its projects follow
  slate ws scan <name> [--register]  find git repositories; --register adds them as projects
  slate add "title" [--details <text> | --details-file <file>|-] [--status <key>] [--milestone <name>]
            [--priority 0-3] [--tags a,b] [--blocked-by <item>]... [--top | --after <item> | --before <item>]
            [--project <project>]
  slate add --from <file.json>|- [--project <project>]
                                     many at once, all or none: a JSON list of { title, details, status, milestone,
                                     priority, tags, blockedBy: [item], refs: [{ type, target, label }] }
  slate rm <item> [--yes]            delete an item for good; one that is finished goes to a done column instead
  slate issue "title" [--details <text> | --details-file <file>|-] [--project <project or path>]
              [--by <who>] [--fingerprint <id>]
                                     report a problem: it waits in the project's Issues tab, off the board, until
                                     accepted; the same fingerprint (or reporter and title) again only counts
  slate issues [--closed | --all] [--project <project or path>]
                                     the project's inbox: open issues, unless told otherwise
  slate issues show <issue>          a report in full: who filed it, from where, how often
  slate issues accept <issue> [--status <col>] [--top | --after <item> | --before <item>]
                                     it becomes an item, at the bottom of the default column unless told otherwise
  slate issues duplicate <issue> <item>
                                     close it as a repeat of that item
  slate issues dismiss|reopen <issue>...
  slate issues dismiss --reporter <who> [--project <project or path>]
                                     all the open issues it filed
  slate thread [item | --project <project>]
                                     what agents and you left on an item, or on the project itself, oldest first
  slate thread note [item | --project <project>] <text>|-
                                     a note on it; the project's newest 5 go with ls, next, start and claim,
                                     for 14 days
  slate thread ask [item | --project <project>] <text>|- [--agent]
                                     a question to the user, or with --agent to whoever works on it; it stays open
                                     until resolved
  slate thread handoff [item] --done <text> --left <text> [--watch-out <text>] [--branch <name>] [--commit <sha>]
                                     when you stop before it is finished: who takes it up next (start, next, show)
                                     sees the last one; branch and commit default to this directory's
  slate thread resolve <question> [<answer>|-]
  slate thread rm <message>          delete a message for good
                                     note, ask, handoff and resolve take --by <who>
  slate review [item] [--all]        the reviews of an item's work, with the findings still open; --all adds the settled
                                     ones, and what is held back while others review the same commit
  slate review show <review>         one with all its findings
  slate review start [item] [--pr <number or url>] [--commit <sha>] [--branch <name>]
                                     before you read: what reviewers of one commit find is held back from each other
                                     until they file; commit and branch default to this directory's
  slate review file [<review> | <item>] --clear | --changes [--summary <text>|-] [--findings <file.json>|-]
             [--finding '<high|medium|low> [<file>[:<line>]] - <what goes wrong>']...
  slate review fixed <finding>... [--commit <sha>]
  slate review declined <finding>... --reason <text>
  slate review duplicate <finding>... --of <finding>
  slate review reopen <finding>...
  slate review rm <review>           delete a review for good, with its findings
                                     start, file and what settles findings take --by <who>
  slate wait [item] [--for <handoff,question,answer,review>] [--after <n>] [--as <who>] [--minutes <n>]
                                     until another agent or you leave one of these on the item (60 minutes); it says
                                     which, and where the next wait goes on; exits with 3 when nothing arrived
  slate wait allow [item] [--wakes <n>]
  slate wait off [item]              waiting is off until you allow it, for that many wake-ups (6), then off again
  slate questions [--workspace <workspace>] [--project <project>]
                                     the open questions waiting for you, in every project, one workspace's or one project
  slate edit [item] [--title <t>] [--details <text> | --details-file <file>|-] [--milestone <m>|none]
             [--priority 0-3] [--tags a,b] [--expect <revision>]
                                     change only the fields given; an empty --details or --tags clears them;
                                     --expect refuses when the item is no longer at that revision
  slate tick [item] [<point>] [--under <heading>]
  slate untick [item] <point> [--under <heading>]
                                     one point of the item's checklist, by all its words, the rest of its
                                     details left as they are; tick without a point lists them
  slate search <text> [--all] [--all-projects | --project <project> | --workspace <workspace>]
               [--status <col>] [--milestone <m>] [--tag <t>] [--limit <n>]
                                     items of this directory's project with the text in their title or details;
                                     --all includes done ones, --all-projects looks everywhere
  slate start <item>                 branch slate/<key>-<title> for an item (key, number or id), checked
                                     out, and the item moved to the first active column
  slate current                      the item the current branch names
  slate claim [item] [--minutes <n>] [--by <who>] [--force]
                                     mark it as worked on here (120 minutes), so slate next elsewhere skips it
  slate release [item] [--by <who>] [--force]
                                     drop the claim
  slate link|unlink <item> blocks|blocked-by|relates <item>
  slate ref add [item] <target> [--type file|url|commit|pr|artifact] [--label <text>]
                                     attach a file (path#L40-80 for lines), URL, commit, PR or artifact to an item
  slate ref rm [item] <target>       detach it
  slate ref show [item] <target> [--full]
                                     an attached file's text, or the lines the ref names (--full: all of it)
  slate moves [item] | [--since <date>] [--until <date>] [--project <project>]
                                     when an item changed column, and who moved it; without one, the project's
  slate touched [item] | [--milestone <m>|none] [--project <project>]
                                     the parts of the architecture an item's commits changed; without one, the project's
  slate columns [--project <project> | --workspace <workspace>]
                                     the columns of the board, in order
  slate columns set <file.json>|- [--project <project> | --workspace <workspace>] [--remap <old>=<new>]...
                                     replace them with a list like the one slate columns --json gives; --remap says
                                     where the items of a column taken out go
  slate columns reset [--project <project>] [--remap <old>=<new>]...
                                     the workspace's columns again
  slate ls [--all] [--status <col>] [--milestone <m>] [--project <project>]
                                     the project's items by column (done columns only with --all)
  slate show [item]                  an item in full, with its commits (default: the branch's item)
  slate mv <item> <column> [--top | --after <item> | --before <item>]
                                     move an item to a column (key or label), at the bottom unless placed
  slate done [item] [--commit HEAD]  to the first done column; --commit attaches the sha (HEAD works)
  slate overview                     every project: how many items in each kind of column, and the next one
  slate stats [--project <project> | --workspace <workspace> | --all-projects]
                                     how it is going: what waits, what is stuck, items made and finished per week,
                                     how long they take, and the open ones by age, column, priority, milestone and tag
  slate artifact ls [--item <item>] [--project <project>] | [--personal]
  slate artifact show <artifact> [--revision <n>]
                                     its content, exactly
  slate artifact export <artifact> [-o <file or folder>] [--pdf | --kit] [--chosen] [--revision <n>] [--force]
                                     to a file: what Download gives, or a PDF (not of a web page or site; it needs
                                     Chrome or another Chromium), or a design's frames as SVG and PNG files in a
                                     zip (--kit); --chosen keeps to its chosen frames
  slate artifact create "title" <file>|- [--kind <kind>] [--note <text>]
                        [--item <item>] [--project <project>] | [--personal]
                                     kinds: markdown (the default; html for an .html file), sheet, html, canvas, design, site
  slate artifact update <artifact> [<file>|- [--kind <kind>] | --edits <file>|- | --ops <file>|-] [--title <t>]
                        [--item <item>|none] [--note <text>] [--expect <revision>]
                                     new content (as another kind, with --kind), exact replacements or ops; the
                                     old content is kept
  slate artifact guide <kind>        how to write that kind, its edits and its ops
  slate artifact revisions <artifact>
  slate artifact restore <artifact> <revision>
                                     what it was then, as a new revision
  slate artifact mv <artifact> <project> [--item <item>] | --personal
                                     to another project, or to your personal space; the old key still opens it
  slate artifact rm <artifact> [--yes]
                                     delete it with its revisions for good
  slate artifact focus               the design frame open in slate, and the shape selected in it
  slate shipped [<ref>] [--since <ref>] [--check|--dry-run]
                                     <ref> is out (default: the newest tag): the items its commits since the
                                     tag before name on a "slate: <key>" line, or are attached to, move to
                                     done, each with its commit; "slate: <key> (part)" and a key only in the
                                     text finish nothing; --check exits 3 when items are left
  slate site push <dir> [--title <t>] [--to <artifact>] [--personal] [--entry <file>]
                                     a folder (a built app's dist) becomes a site artifact in this project
                                     (or your personal space), or replaces the site --to names
  slate hooks install [--require] [--shipped-check] | uninstall | status
                                     a git commit-msg hook adding "slate: <key>" on slate/<key> branches;
                                     --require refuses a commit that names no item of this project
                                     ("slate: none" passes);
                                     --shipped-check lets the Claude Code plugin say when a tag's items are not done
  slate next [--milestone <name>] [--project <project>]
                                     the next unblocked item for the project in this directory;
                                     --milestone none keeps to items without a milestone
  slate scan todos [--add] [--project <project>]
                                     TODO/FIXME comments in the project (git-ignored files
                                     skipped); --add makes backlog items of the untracked ones
  slate export [project] [-o <file>] the project as a board file (markdown) to stdout or a file
  slate import <file> [--project <p>] [--dry-run] [--prune] [--force]
                                     apply a board file; --dry-run shows the plan, --prune deletes
                                     what the file lacks, --force overwrites items changed since export
  slate arch generate [--out <dir>]|check [--root <dir>]
                                     the architecture map of this repository (docs/architecture: facts.json
                                     and views), from .slate/arch.json or a config derived from the layout;
                                     check (the default) exits 1 when it is stale; generate needs TypeScript 7
  slate arch verify [file] [--write] check agent-proposed components.json against facts.json; --write drops
                                     unsupported edges and writes components.json and components.md

An <item> is a key (SLT-42), a number in this project (42) or an id; left out, the branch's item. "-" reads stdin.
A <project> is a key (SLT), a name or an id. --project names it in place of this directory's, for a project without
a repository or from anywhere; a bare item number in the same command is then that project's.
An <issue> is a key (SLT-I3), I3 in this project, or an id. In its commands an item's bare number is one of the
issue's project. A <question> or <message> is a key (SLT-M3), M3 in this project, or an id; a <review>
is SLT-R12 or R12, and a <finding> SLT-R12.3 or R12.3.
ls, show, next, current, search, overview, stats, project ls, show and pins, ws ls, columns, moves, touched, issues and its
commands, thread, questions, review and review show, artifact ls, show, revisions and focus take --json: one line.
rm, project rm, ws rm and artifact rm ask first; where nobody can answer they need --yes.

Every command that talks to the server takes --port <n> (default 4848, or SLATE_PORT).
HTML frames are drawn for agents by the Chrome, Edge, Chromium or Brave installed here, or by the
browser SLATE_BROWSER names (or "browser" in $SLATE_HOME/config.json, which a service sees too).
SLATE_NO_UPDATE_CHECK=1, or "updateCheck": false in that file, turns off the daily check for a newer version.
Data lives in $SLATE_HOME (default ~/.slate). With SLATE_NO_START=1, commands fail instead of
starting a server when none is running.
`;

async function execute(cmd: Command): Promise<number> {
  if (cmd.name === "version") {
    console.log(VERSION);
    return 0;
  }
  if (cmd.name === "help") {
    process.stdout.write(USAGE);
    return 0;
  }
  if (cmd.name === "arch") {
    // Local to the repository: no server, no slate home.
    return (await import("./arch.js")).archCommand(cmd);
  }
  if (cmd.name === "artifact-guide") {
    for (const line of (await import("./artifact.js")).artifactGuide(cmd.kind)) console.log(line);
    return 0;
  }
  const { resolvePort, liveLock, home, health } = await import("./local.js");
  if (cmd.name === "connect") {
    // Only a port asked for is written down: without one, `slate mcp` finds the running server or the service's port.
    const asked = cmd.port ?? process.env.SLATE_PORT;
    const { connect, realConnectDeps } = await import("./connect.js");
    const { serviceFor } = await import("./service.js");
    // Where an entry without a port goes; an agent may not pass SLATE_PORT on, so it does not count.
    const servicePort = serviceFor()?.unit()?.port;
    const usual = resolvePort(undefined, servicePort, {});
    return connect(realConnectDeps(usual, servicePort, liveLock() !== null), { list: cmd.list, yes: cmd.yes, dryRun: cmd.dryRun, ...(asked === undefined ? {} : { port: resolvePort(asked) }) });
  }
  const { serviceFor } = await import("./service.js");
  const service = serviceFor();
  const port = resolvePort("port" in cmd ? cmd.port : undefined, service?.unit()?.port);
  const print = (lines: string[]) => {
    for (const line of lines) console.log(line);
    return 0;
  };

  switch (cmd.name) {
    case "start": {
      const { startDaemon, startForeground } = await import("./commands.js");
      if (cmd.daemon) return startDaemon(port, service);
      return startForeground(port, { open: cmd.open, service: cmd.service });
    }
    case "mcp": {
      const { mcpStdio } = await import("./commands.js");
      return mcpStdio(port);
    }
    case "stop":
      return (await import("./lifecycle.js")).stopCommand(service);
    case "restart":
      return (await import("./restart.js")).restartCommand(service, port);
    case "status":
      return (await import("./lifecycle.js")).statusCommand(service, port, VERSION);
    case "service": {
      const { serviceCommand } = await import("./service-command.js");
      return serviceCommand(cmd.action, service, cmd.port !== undefined ? port : undefined);
    }
    case "hooks": {
      // Local to the repository: no server is started, and only `check` asks a running one.
      const hooks = await import("./hooks.js");
      if (cmd.action === "status") {
        const on = await hooks.hookInstalled(process.cwd());
        console.log(on ? "slate commit-msg hook: installed" : "slate commit-msg hook: not installed (slate hooks install)");
        const policy = await hooks.hookPolicy(process.cwd());
        if (policy.require) console.log(`  commits must name an item (${hooks.REQUIRE_KEY})${on ? "" : ", once the hook is installed"}`);
        if (policy.shippedCheck) console.log(`  the Claude Code plugin checks the newest tag's items (${hooks.SHIPPED_CHECK_KEY})`);
        return on ? 0 : 1;
      }
      if (cmd.action === "check") {
        const [{ readFileSync }, { api, ApiError }] = await Promise.all([import("node:fs"), import("./http.js")]);
        const q = encodeURIComponent;
        const { ok, lines } = await hooks.checkMessage(
          readFileSync(cmd.file!, "utf8"),
          {
            health: async () => (await health(port)) !== null,
            // Outside every workspace the server answers with an error; inside one, with no project.
            project: () =>
              api<{ project: { id: string } | null }>(port, "GET", `/context?cwd=${q(process.cwd())}`).then(
                (ctx) => ctx.project?.id ?? null,
                (err: unknown) => {
                  if (err instanceof ApiError && err.status < 500) return null;
                  throw err;
                },
              ),
            projectOf: (key) =>
              api<{ projectId: string }>(port, "GET", `/items/${q(key)}`).then(
                (item) => item.projectId,
                (err: unknown) => {
                  // 404: no such item; 400: a token that only looks like a key.
                  if (err instanceof ApiError && (err.status === 404 || err.status === 400)) return null;
                  throw err;
                },
              ),
          },
          await hooks.commentChar(process.cwd()),
        );
        for (const line of lines) console.error(line);
        return ok ? 0 : hooks.HOOK_REFUSED;
      }
      const lines =
        cmd.action === "install"
          ? await hooks.installHook(process.cwd(), undefined, { ...(cmd.require ? { require: true } : {}), ...(cmd.shippedCheck ? { shippedCheck: true } : {}) })
          : await hooks.uninstallHook(process.cwd());
      for (const line of lines) console.log(line);
      return 0;
    }
    case "upgrade": {
      const { realUpgradeDeps, upgrade } = await import("./upgrade.js");
      const deps = realUpgradeDeps(service, VERSION, port);
      if (cmd.check) return upgrade(deps, { check: true });
      const { UPDATE_ID, recorded } = await import("./update.js");
      const id = process.env[UPDATE_ID] ?? null;
      // The server it starts does not pass it on to the next one.
      delete process.env[UPDATE_ID];
      return recorded(deps, home(), id);
    }
    case "doctor": {
      const [{ doctor, formatCheck }, { loadMigrations }, { BIN }, { api }, { health }] = await Promise.all([
        import("./doctor.js"),
        import("@slate/core"),
        import("./daemon.js"),
        import("./http.js"),
        import("./local.js"),
      ]);
      const checks = await doctor({
        home: home(),
        port,
        service,
        bin: BIN,
        expectedSchema: loadMigrations().at(-1)?.version ?? 0,
        health,
        projects: async (p) => {
          const spaces = new Map((await api<{ id: string; name: string; rootPath: string }[]>(p, "GET", "/workspaces")).map((w) => [w.id, w]));
          const all = await api<{ name: string; key: string | null; path: string; noRepository?: boolean; workspaceId: string }[]>(p, "GET", "/projects");
          return all.filter((x) => !x.noRepository).map(({ name, key, path, workspaceId }) => {
            const ws = spaces.get(workspaceId);
            return { name, key, path, ...(ws ? { workspace: { name: ws.name, rootPath: ws.rootPath } } : {}) };
          });
        },
        roadmaps: async (p) => {
          const kept = (await api<{ id: string; name: string; roadmapFile: string | null }[]>(p, "GET", "/projects")).filter((x) => x.roadmapFile);
          return Promise.all(kept.map(async (x) => ({ name: x.name, ...(await api<{ state: string; file: string }>(p, "GET", `/projects/${x.id}/roadmap-file`)) })));
        },
      });
      for (const c of checks) console.log(formatCheck(c));
      return checks.some((c) => c.level === "fail") ? 1 : 0;
    }
    case "export": {
      const { exportProject, exportWritten } = await import("./client.js");
      const markdown = await exportProject(port, home(), process.cwd(), cmd.project);
      if (!cmd.output) {
        process.stdout.write(markdown);
        // `slate export > docs/ROADMAP.md`: a write to a file is done once it returns.
        const { fstatSync } = await import("node:fs");
        if (fstatSync(1).isFile()) await exportWritten(port, process.cwd(), cmd.project);
        return 0;
      }
      const { writeFileSync } = await import("node:fs");
      writeFileSync(cmd.output, markdown);
      await exportWritten(port, process.cwd(), cmd.project);
      console.log(`wrote ${cmd.output}`);
      return 0;
    }
  }

  // The rest talk to the server, starting one like `slate mcp` does, unless SLATE_NO_START is set
  // (the Claude Code plugin's hook and status line must never launch a daemon).
  const [{ ensureServer }, client, items] = await Promise.all([import("./commands.js"), import("./client.js"), import("./items.js")]);
  // Only when it is needed: `slate current` runs on every status line.
  const artifacts = () => import("./artifact.js");
  const manage = () => import("./manage.js");
  const asked = async ({ yes }: { yes: boolean }) => {
    const { askYes, atTerminal } = await import("./confirm.js");
    return { yes, ask: atTerminal() ? askYes : null };
  };
  const withDetails = async <C extends { name: string; details?: string; detailsFile?: string }>(c: C): Promise<C> =>
    c.detailsFile === undefined ? c : { ...c, details: await artifacts().then(async (a) => a.someText(await a.readInput(c.detailsFile!, process.cwd()), `no text in ${c.detailsFile === "-" ? "stdin" : c.detailsFile}, ${c.name === "add" ? "so no item was added; leave the option out for an item without details" : c.name === "issue" ? "so nothing was filed" : `so nothing was changed; --details "" clears the details`}`)) };
  /** The text, or stdin's for "-". */
  const fromStdin = async (text: string, otherwise: string) => (text === "-" ? artifacts().then(async (a) => a.someText(await a.readInput("-", process.cwd()), `no text in stdin, ${otherwise}`)) : text);
  // Someone at a terminal is the user; output that goes to a program is an agent's (or a script's).
  const forProgram = !process.stdout.isTTY;
  const author = forProgram ? "agent" : "user";
  if (process.env.SLATE_NO_START) {
    if (!(await health(port))) throw new Error(`no slate server on port ${port} (SLATE_NO_START is set)`);
  } else await ensureServer(port);
  switch (cmd.name) {
    case "project-add":
      return print(await client.projectAdd(port, process.cwd(), cmd.project, cmd));
    case "project-path":
      return print(await client.projectPath(port, cmd.project, cmd.dir));
    case "project-pin":
      return print(await client.projectPin(port, process.cwd(), cmd.project, cmd.at ?? true));
    case "project-unpin":
      return print(await client.projectPin(port, process.cwd(), cmd.project, false));
    case "project-pins":
      return print(await client.projectPins(port, cmd.json));
    case "project-ls":
      return print(await (await manage()).listProjects(port, cmd));
    case "project-show":
      return print(await (await manage()).showProject(port, process.cwd(), cmd.project, cmd.json));
    case "project-set":
      return print(await (await manage()).setProject(port, process.cwd(), cmd.project, cmd.settings));
    case "project-archive":
      return print(await (await manage()).archiveProject(port, process.cwd(), cmd.project, cmd.archived));
    case "project-rm":
      return print(await (await manage()).removeProject(port, process.cwd(), cmd.project, await asked(cmd)));
    case "ws-ls":
      return print(await (await manage()).listWorkspaces(port, cmd.json));
    case "ws-rename":
      return print(await (await manage()).renameWorkspace(port, cmd.workspace, cmd.to));
    case "ws-rm":
      return print(await (await manage()).removeWorkspace(port, cmd.workspace, await asked(cmd)));
    case "ws-export": {
      const text = await (await manage()).exportWorkspace(port, cmd.workspace);
      if (!cmd.output) process.stdout.write(text);
      else {
        (await import("node:fs")).writeFileSync(cmd.output, text);
        console.log(`wrote ${cmd.output}`);
      }
      return 0;
    }
    case "columns":
      return print(await (await manage()).showColumns(port, process.cwd(), cmd, cmd.json));
    case "columns-set":
      return print(await (await manage()).setColumns(port, process.cwd(), cmd, await artifacts().then((a) => a.readInput(cmd.file, process.cwd())), cmd.remap));
    case "columns-reset":
      return print(await (await manage()).setColumns(port, process.cwd(), cmd, null, cmd.remap));
    case "add-many":
      return print(await (await manage()).addItems(port, process.cwd(), await artifacts().then((a) => a.readInput(cmd.file, process.cwd())), cmd.project));
    case "rm":
      return print(await (await manage()).removeItem(port, process.cwd(), cmd.item, await asked(cmd)));
    case "ref-show":
      process.stdout.write(await (await manage()).showRef(port, process.cwd(), cmd));
      return 0;
    case "touched":
      return print(await (await manage()).touched(port, process.cwd(), cmd));
    case "moves":
      return print(await (await manage()).listMoves(port, process.cwd(), cmd));
    case "artifact-revisions":
      return print(await (await artifacts()).listRevisions(port, process.cwd(), cmd));
    case "artifact-restore":
      return print(await (await artifacts()).restoreRevision(port, process.cwd(), author, cmd));
    case "artifact-mv":
      return print(await (await artifacts()).moveArtifact(port, process.cwd(), cmd));
    case "artifact-rm":
      return print(await (await artifacts()).removeArtifact(port, process.cwd(), cmd.artifact, await asked(cmd)));
    case "artifact-focus":
      return print(await (await artifacts()).showFocus(port, cmd.json));
    case "ws-path":
      return print(await client.wsPath(port, cmd.workspace, cmd.dir));
    case "ws-add":
      return print(await client.wsAdd(port, cmd.workspace, cmd.path));
    case "ws-scan":
      return print(await client.wsScan(port, cmd.workspace, cmd.register));
    case "add":
      return print(await client.addItem(port, process.cwd(), await withDetails(cmd)));
    case "issue": {
      const { name: _, port: __, detailsFile: ___, by = author, ...issue } = await withDetails(cmd);
      return print(await (await import("./issues.js")).fileIssue(port, process.cwd(), { ...issue, by }));
    }
    case "issues-ls":
      return print(await (await import("./issues.js")).listIssues(port, process.cwd(), { ...cmd, forProgram }));
    case "issues-show":
      return print(await (await import("./issues.js")).showIssue(port, process.cwd(), cmd.issue, { ...cmd, forProgram }));
    case "issues-decide-many":
      return print(await (await import("./issues.js")).decideIssues(port, process.cwd(), cmd));
    case "issues-decide":
      return print(await (await import("./issues.js")).decideIssue(port, process.cwd(), { ...cmd, forProgram }));
    case "thread":
      return print(await (await import("./thread.js")).showThread(port, process.cwd(), { ...cmd, forProgram }));
    case "wait": {
      const { lines, code } = await (await import("./wait.js")).waitFor(port, process.cwd(), cmd);
      print(lines);
      return code;
    }
    case "wait-allow":
      return print(await (await import("./wait.js")).allowWakes(port, process.cwd(), cmd));
    case "questions":
      return print(await (await import("./thread.js")).listQuestions(port, process.cwd(), { ...cmd, forProgram }));
    case "thread-post": {
      const { name: _, port: __, by = author, ...message } = cmd;
      const text = message.text === undefined ? {} : { text: await fromStdin(message.text, "so nothing was written") };
      const commit = message.commit === undefined ? {} : { commit: await client.commitSha(process.cwd(), message.commit) };
      return print(await (await import("./thread.js")).postMessage(port, process.cwd(), { ...message, ...text, ...commit, by }));
    }
    case "thread-resolve": {
      const { answer, by = author, message } = cmd;
      return print(await (await import("./thread.js")).resolveQuestion(port, process.cwd(), { message, by, ...(answer === undefined ? {} : { answer: await fromStdin(answer, "so the question stays open") }) }));
    }
    case "thread-rm":
      return print(await (await import("./thread.js")).removeMessage(port, process.cwd(), cmd.message));
    case "review":
      return print(await (await import("./review.js")).listReviews(port, process.cwd(), { ...cmd, forProgram }));
    case "review-show":
      return print(await (await import("./review.js")).showReview(port, process.cwd(), { ...cmd, forProgram }));
    case "review-start": {
      const { name: _, port: __, by = author, commit, ...about } = cmd;
      const sha = commit === undefined ? {} : { commit: await client.commitSha(process.cwd(), commit) };
      return print(await (await import("./review.js")).startReview(port, process.cwd(), { ...about, ...sha, by }));
    }
    case "review-file": {
      const { name: _, port: __, by = author, commit, verdict, summary, findings: said, findingsFile, ...about } = cmd;
      const { fileReview, findingsOf } = await import("./review.js");
      const sha = commit === undefined ? {} : { commit: await client.commitSha(process.cwd(), commit) };
      const findings = [...said, ...(findingsFile === undefined ? [] : findingsOf(await artifacts().then((a) => a.readInput(findingsFile, process.cwd()))))];
      const report = { verdict, findings, ...(summary === undefined ? {} : { summary: await fromStdin(summary, "so nothing was filed") }) };
      return print(await fileReview(port, process.cwd(), { ...about, ...sha, by, named: cmd.by !== undefined, report }));
    }
    case "review-settle": {
      const { name: _, port: __, by = author, commit, ...settle } = cmd;
      const sha = commit === undefined ? {} : { commit: await client.commitSha(process.cwd(), commit) };
      return print(await (await import("./review.js")).settleFindings(port, process.cwd(), { ...settle, ...sha, by }));
    }
    case "review-rm":
      return print(await (await import("./review.js")).removeReview(port, process.cwd(), cmd.review));
    case "edit": {
      const { name: _, port: __, detailsFile: ___, ...edit } = await withDetails(cmd);
      return print(await items.editItem(port, process.cwd(), edit));
    }
    case "search":
      return print(await items.searchItems(port, process.cwd(), cmd));
    case "tick":
      return print(await items.tickItem(port, process.cwd(), cmd));
    case "claim":
      return print(await items.claimItem(port, process.cwd(), { ...cmd, forProgram }));
    case "release":
      return print(await items.releaseItem(port, process.cwd(), cmd));
    case "link":
      return print(await items.linkItems(port, process.cwd(), cmd));
    case "ref-add":
      return print(await items.addRef(port, process.cwd(), cmd));
    case "ref-rm":
      return print(await items.removeRef(port, process.cwd(), cmd));
    case "overview":
      return print(await items.overview(port, cmd.json));
    case "stats":
      return print(await (await import("./stats.js")).showStats(port, process.cwd(), cmd));
    case "artifact-ls":
      return print(await (await artifacts()).listArtifacts(port, process.cwd(), cmd));
    case "artifact-show":
      process.stdout.write(await (await artifacts()).showArtifact(port, process.cwd(), cmd));
      return 0;
    case "artifact-export":
      return print(await (await artifacts()).exportArtifactFile(port, process.cwd(), cmd));
    case "artifact-create":
      return print(await (await artifacts()).createArtifact(port, process.cwd(), author, cmd));
    case "artifact-update":
      return print(await (await artifacts()).updateArtifact(port, process.cwd(), author, cmd));
    case "next":
      return print(await client.nextItem(port, process.cwd(), cmd.milestone, cmd.json, cmd.project, forProgram));
    case "scan-todos":
      return print(await client.scanTodos(port, process.cwd(), cmd.add, cmd.project));
    case "ls":
      return print(await client.listItems(port, process.cwd(), { ...cmd, forProgram }));
    case "show":
      return print(await client.showItem(port, process.cwd(), cmd.item, cmd.json, forProgram));
    case "mv":
      return print(await client.moveItem(port, process.cwd(), cmd.item, cmd.column, cmd));
    case "done":
      return print(await client.doneItem(port, process.cwd(), cmd.item, cmd.commit));
    case "shipped": {
      const { shipped } = await import("./shipped.js");
      const result = await shipped(port, process.cwd(), cmd);
      print(result.lines);
      return result.code;
    }
    case "site-push": {
      const { sitePush } = await import("./site.js");
      return print(await sitePush(port, process.cwd(), cmd));
    }
    case "start-item":
      return print(await client.startItem(port, process.cwd(), cmd.item, undefined, forProgram));
    case "current": {
      const lines = await client.currentItem(port, process.cwd(), cmd.json);
      print(lines);
      return lines[0] === "null" || lines[0]?.startsWith("no current item") ? 1 : 0;
    }
    case "import": {
      const { readFileSync } = await import("node:fs");
      const { project, result } = await client.importProject(port, process.cwd(), readFileSync(cmd.file, "utf8"), cmd);
      print(client.formatImport(cmd.file, project, result));
      return result.conflicts.length > 0 ? 1 : 0;
    }
  }
}

async function main(argv: string[]): Promise<number> {
  let cmd: Command;
  try {
    cmd = parseCommand(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`slate: ${err.message}\nrun \`slate help\` for usage`);
      return 2;
    }
    throw err;
  }
  const code = await execute(cmd);
  // Imported with this file: after an upgrade the files it would be read from are another version's.
  if (code === 0) await tellOfUpdate(cmd, VERSION).catch(() => {});
  return code;
}

main(process.argv.slice(2)).then(
  // Once what was written is out: a pipe still holds what its reader has not taken, and exit would drop it.
  (code) => process.stdout.write("", () => process.exit(code)),
  (err: unknown) => {
    console.error(`slate: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  },
);
