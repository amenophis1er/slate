#!/usr/bin/env node
import { type Command, UsageError, parseCommand } from "./args.js";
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
  slate mcp                          stdio MCP server for Claude Code; starts the server if needed
  slate project path <project> [<folder>]
                                     the project's repository moved: point it at <folder> (default: here)
  slate ws add <name> <path>         create a workspace
  slate ws path <workspace> [<folder>]
                                     the workspace's folder moved: point it at <folder> (default: here); its projects follow
  slate ws scan <name> [--register]  find git repositories; --register adds them as projects
  slate add "title" [--status <key>] [--milestone <name>] [--blocked-by <id>]...
  slate start <item>                 branch slate/<key>-<title> for an item (key, number or id), checked
                                     out, and the item moved to the first active column
  slate current                      the item the current branch names
  slate ls [--all] [--status <col>] [--milestone <m>]
                                     the project's items by column (done columns only with --all)
  slate show [item]                  an item in full, with its commits (default: the branch's item)
  slate mv <item> <column> [--top]   move an item to a column (key or label)
  slate done [item] [--commit HEAD]  to the first done column; --commit attaches the sha (HEAD works)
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
  slate next [--milestone <name>]    the next unblocked item for the project in this directory;
                                     --milestone none keeps to items without a milestone
  slate scan todos [--add]           TODO/FIXME comments in this directory's project (git-ignored files
                                     skipped); --add makes backlog items of the untracked ones
  slate export [project] [-o <file>] the project as a board file (markdown) to stdout or a file
  slate import <file> [--project <p>] [--dry-run] [--prune] [--force]
                                     apply a board file; --dry-run shows the plan, --prune deletes
                                     what the file lacks, --force overwrites items changed since export
  slate arch generate [--out <dir>]|check [--root <dir>]
                                     the architecture map of this repository (docs/architecture: facts.json
                                     and views), from .slate/arch.json or a config derived from the layout;
                                     check (the default) exits 1 when it is stale; generate needs TypeScript 7+
  slate arch verify [file] [--write] check agent-proposed components.json against facts.json; --write drops
                                     unsupported edges and writes components.json and components.md

Every command that talks to the server takes --port <n> (default 4848, or SLATE_PORT).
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
  const { resolvePort, home, health } = await import("./local.js");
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
      return (await import("./lifecycle.js")).restartCommand(service, port);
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
      return upgrade(realUpgradeDeps(service, VERSION, port), { check: cmd.check });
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
          return (await api<{ name: string; key: string | null; path: string; workspaceId: string }[]>(p, "GET", "/projects")).map(({ name, key, path, workspaceId }) => {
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
      const { exportProject } = await import("./client.js");
      const markdown = await exportProject(port, home(), process.cwd(), cmd.project);
      if (!cmd.output) {
        process.stdout.write(markdown);
        return 0;
      }
      const { writeFileSync } = await import("node:fs");
      writeFileSync(cmd.output, markdown);
      console.log(`wrote ${cmd.output}`);
      return 0;
    }
  }

  // The rest talk to the server, starting one like `slate mcp` does, unless SLATE_NO_START is set
  // (the Claude Code plugin's hook and status line must never launch a daemon).
  const [{ ensureServer }, client] = await Promise.all([import("./commands.js"), import("./client.js")]);
  if (process.env.SLATE_NO_START) {
    if (!(await health(port))) throw new Error(`no slate server on port ${port} (SLATE_NO_START is set)`);
  } else await ensureServer(port);
  switch (cmd.name) {
    case "project-path":
      return print(await client.projectPath(port, cmd.project, cmd.dir));
    case "ws-path":
      return print(await client.wsPath(port, cmd.workspace, cmd.dir));
    case "ws-add":
      return print(await client.wsAdd(port, cmd.workspace, cmd.path));
    case "ws-scan":
      return print(await client.wsScan(port, cmd.workspace, cmd.register));
    case "add":
      return print(await client.addItem(port, process.cwd(), cmd));
    case "next":
      return print(await client.nextItem(port, process.cwd(), cmd.milestone));
    case "scan-todos":
      return print(await client.scanTodos(port, process.cwd(), cmd.add));
    case "ls":
      return print(await client.listItems(port, process.cwd(), cmd));
    case "show":
      return print(await client.showItem(port, process.cwd(), cmd.item));
    case "mv":
      return print(await client.moveItem(port, process.cwd(), cmd.item, cmd.column, cmd.top));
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
      return print(await client.startItem(port, process.cwd(), cmd.item));
    case "current": {
      const lines = await client.currentItem(port, process.cwd());
      print(lines);
      return lines[0]?.startsWith("no current item") ? 1 : 0;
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
  return execute(cmd);
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`slate: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  },
);
