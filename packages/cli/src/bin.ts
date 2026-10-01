#!/usr/bin/env node
import { type Command, UsageError, parseCommand } from "./args.js";
import { VERSION } from "./version.js";

const USAGE = `roadboard ${VERSION}

Usage:
  roadboard                              start in the foreground and open the browser
  roadboard start [--daemon|--service]   start (detached with --daemon; --service is for the init system)
  roadboard stop | restart | status      control the running server or service
  roadboard service install [--port <n>] register a user service that starts at login (launchd / systemd --user)
  roadboard service uninstall|start|stop|restart|status
  roadboard upgrade [--check]            back up, install the latest version, migrate, restart
  roadboard doctor                       check database, schema, lock, service unit, port, project paths
  roadboard mcp                          stdio MCP server for Claude Code; starts the server if needed
  roadboard ws add <name> <path>         create a workspace
  roadboard ws scan <name> [--register]  find git repositories; --register adds them as projects
  roadboard add "title" [--status <key>] [--milestone <name>] [--blocked-by <id>]...
  roadboard next                         the next unblocked item for the project in this directory
  roadboard export [project]             project markdown to stdout

Every command that talks to the server takes --port <n> (default 4848, or ROADBOARD_PORT).
Data lives in $ROADBOARD_HOME (default ~/.roadboard).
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
  const { resolvePort, home } = await import("./local.js");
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
    case "upgrade": {
      const { realUpgradeDeps, upgrade } = await import("./upgrade.js");
      return upgrade(realUpgradeDeps(service, VERSION, port), { check: cmd.check });
    }
    case "doctor": {
      const [{ doctor, formatCheck }, { loadMigrations }, { BIN }, { api }, { health }] = await Promise.all([
        import("./doctor.js"),
        import("@roadboard/core"),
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
        projects: async (p) => (await api<{ name: string; path: string }[]>(p, "GET", "/projects")).map(({ name, path }) => ({ name, path })),
      });
      for (const c of checks) console.log(formatCheck(c));
      return checks.some((c) => c.level === "fail") ? 1 : 0;
    }
    case "export": {
      const { exportProject } = await import("./client.js");
      process.stdout.write(await exportProject(port, home(), process.cwd(), cmd.project));
      return 0;
    }
  }

  // The rest talk to the server, starting one like `roadboard mcp` does.
  const [{ ensureServer }, client] = await Promise.all([import("./commands.js"), import("./client.js")]);
  await ensureServer(port);
  switch (cmd.name) {
    case "ws-add":
      return print(await client.wsAdd(port, cmd.workspace, cmd.path));
    case "ws-scan":
      return print(await client.wsScan(port, cmd.workspace, cmd.register));
    case "add":
      return print(await client.addItem(port, process.cwd(), cmd));
    case "next":
      return print(await client.nextItem(port, process.cwd()));
  }
}

async function main(argv: string[]): Promise<number> {
  let cmd: Command;
  try {
    cmd = parseCommand(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`roadboard: ${err.message}\nrun \`roadboard help\` for usage`);
      return 2;
    }
    throw err;
  }
  return execute(cmd);
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`roadboard: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  },
);
