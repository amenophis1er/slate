import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { UPDATE_CHECK_INTERVAL_MS, readUpdateCache, updateCheckOff, updateStatus } from "@slate/server/update-check";
import type { Command } from "./args.js";
import { home } from "./local.js";

/** Commands that say it themselves, that a program runs, or whose end is not the end of something the user did. */
const QUIET = new Set<Command["name"]>(["version", "help", "status", "upgrade", "mcp", "start", "stop", "hooks", "current"]);

/**
 * Says after a command that a newer version is out, once a day, to someone at a terminal: never where a program reads the
 * output. It asks nobody: the server looked it up.
 */
export async function tellOfUpdate(
  cmd: Command,
  version: string,
  { dir = home(), env = process.env, tty = !!process.stdout.isTTY && !!process.stderr.isTTY, now = Date.now(), say = (line: string) => console.error(line) } = {},
): Promise<void> {
  if (!tty || env.CI || QUIET.has(cmd.name) || ("json" in cmd && cmd.json) || updateCheckOff(dir, env)) return;
  const { latestVersion, updateAvailable } = updateStatus(version, readUpdateCache(dir)?.latestVersion ?? null);
  if (!updateAvailable) return;
  const told = path.join(dir, "update-told.json");
  try {
    const last = JSON.parse(readFileSync(told, "utf8")) as { version?: string; at?: number };
    if (last.version === latestVersion && now - (last.at ?? 0) < UPDATE_CHECK_INTERVAL_MS) return;
  } catch {
    // not told yet
  }
  writeFileSync(told, JSON.stringify({ version: latestVersion, at: now }), { mode: 0o600 });
  say(`\nslate ${latestVersion} is out (this is ${version}): slate upgrade`);
}
