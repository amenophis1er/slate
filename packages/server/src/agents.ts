import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { catalog } from "@slate/mcp";

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/**
 * How Claude Code reaches slate on this machine: the slate plugin installed (its skills, hooks and MCP server), and
 * slate added as a user-scope MCP server (`claude mcp add --scope user slate`). Read from Claude Code's own files.
 */
export function claudeSetup(home: string = homedir()): { plugin: boolean; mcp: boolean } {
  const installed = readJson(join(home, ".claude", "plugins", "installed_plugins.json")) as { plugins?: Record<string, unknown> } | null;
  const plugin = Object.keys(installed?.plugins ?? {}).some((k) => k.startsWith("slate@"));
  const config = readJson(join(home, ".claude.json")) as { mcpServers?: Record<string, unknown> } | null;
  const mcp = Object.hasOwn(config?.mcpServers ?? {}, "slate");
  return { plugin, mcp };
}

let cached: ReturnType<typeof catalog> | null = null;

/** What the Agents page shows: the MCP server's tools and prompts, and how Claude Code is set up. */
export function agentsInfo(home?: string) {
  cached ??= catalog();
  return { ...cached, claude: claudeSetup(home) };
}
