#!/usr/bin/env node
import { parseArgs } from "node:util";
import { mcpStdio, startDaemon, startForeground } from "./commands.js";
import { resolvePort } from "./local.js";
import { VERSION } from "./version.js";

const USAGE = `roadboard ${VERSION}

Usage:
  roadboard start [--daemon] [--port <n>]   start the server (foreground, or detached with --daemon)
  roadboard mcp [--port <n>]                stdio MCP server for Claude Code; starts the server if needed
`;

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case "start": {
      const { values } = parseArgs({ args: rest, options: { daemon: { type: "boolean" }, port: { type: "string" } } });
      const port = resolvePort(values.port);
      return values.daemon ? startDaemon(port) : startForeground(port);
    }
    case "mcp": {
      const { values } = parseArgs({ args: rest, options: { port: { type: "string" } } });
      return mcpStdio(resolvePort(values.port));
    }
    case "--version":
    case "-v":
      console.log(VERSION);
      return 0;
    case undefined:
    case "help":
    case "--help":
    case "-h":
      process.stdout.write(USAGE);
      return command === undefined ? 1 : 0;
    default:
      process.stderr.write(`unknown command: ${command}\n\n${USAGE}`);
      return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`roadboard: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  },
);
