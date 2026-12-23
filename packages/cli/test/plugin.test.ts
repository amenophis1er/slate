// The Claude Code plugin's shell scripts (plugin/scripts), run against a temp server and repository
// through a `slate` on PATH that runs this package's source.
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { start } from "@slate/server";
import { describe, expect, it } from "vitest";
import { addItem, startItem, wsAdd, wsScan } from "../src/client.js";
import { api } from "../src/http.js";
import { health } from "../src/local.js";
import { cleanups, freePort, tempDir } from "./helpers.js";

const cli = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = path.resolve(cli, "../..");
const scripts = path.join(repoRoot, "plugin/scripts");
const tsx = path.join(repoRoot, "node_modules/.bin/tsx");

function binDir(body: string): string {
  const dir = tempDir();
  writeFileSync(path.join(dir, "slate"), `#!/bin/sh\n${body}\n`);
  chmodSync(path.join(dir, "slate"), 0o755);
  // tsx runs `node` from PATH; link only node, so no installed slate on its directory is found.
  symlinkSync(process.execPath, path.join(dir, "node"));
  return dir;
}
const realSlate = () => binDir(`exec "${tsx}" --conditions=@slate/source "${path.join(cli, "src/bin.ts")}" "$@"`);

interface Run {
  code: number;
  stdout: string;
  stderr: string;
  ms: number;
}

function runScript(script: string, cwd: string, env: Record<string, string>, stdin: string): Promise<Run> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = execFile("sh", [path.join(scripts, script)], { cwd, env, encoding: "utf8" }, (err, stdout, stderr) =>
      resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, stdout, stderr, ms: Date.now() - started }),
    );
    child.stdin!.end(stdin);
  });
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();

async function setup() {
  const home = tempDir();
  const port = await freePort();
  const server = await start({ home, port, version: "test" });
  if (server.status !== "started") throw new Error("expected start");
  let open = true;
  const stop = async () => {
    if (open) await server.close();
    open = false;
  };
  cleanups.push(stop);
  const root = tempDir();
  const app = path.join(root, "app");
  mkdirSync(app);
  git(app, "init", "-q", "-b", "main");
  mkdirSync(path.join(app, "docs"));
  writeFileSync(path.join(app, "docs/plan.md"), "# plan\n");
  git(app, "add", ".");
  git(app, "commit", "-q", "-m", "init");
  await wsAdd(port, "mine", root);
  await wsScan(port, "mine", true);
  const key = /^added (\S+) /.exec((await addItem(port, app, { title: "Ship the importer", blockedBy: [] }))[0]!)![1]!;
  const item = await api<{ id: string; revision: number }>(port, "GET", `/items/${key}`);
  await api(port, "PATCH", `/items/${item.id}`, { details: "Parse the board file.\nApply it.", expectedRevision: item.revision });
  await api(port, "POST", `/items/${item.id}/refs`, { type: "file", target: "docs/plan.md", label: "plan" });
  // Only this test's server: a temp home and port, never the user's daemon.
  const env = { PATH: `${realSlate()}:/usr/bin:/bin`, HOME: home, SLATE_HOME: home, SLATE_PORT: String(port), SLATE_HOOK_TIMEOUT: "30", SLATE_STATUS_TIMEOUT: "30" };
  return { home, port, app, key, env, stop };
}

const hookInput = (cwd: string) => JSON.stringify({ session_id: "s", hook_event_name: "SessionStart", source: "startup", cwd });
const statusInput = (cwd: string) => JSON.stringify({ cwd, workspace: { current_dir: cwd, project_dir: cwd }, model: { display_name: "Opus" } });

describe("plugin scripts", () => {
  it("print the branch's item as session context and in the status line, and nothing off item branches", { timeout: 120_000 }, async () => {
    const { app, key, env, port, stop } = await setup();

    // On main: silent, and slate is not even run.
    for (const [script, input] of [["session-start.sh", hookInput(app)], ["statusline.sh", statusInput(app)]] as const) {
      expect(await runScript(script, "/", env, input)).toMatchObject({ code: 0, stdout: "" });
    }

    await startItem(port, app, key);
    const hook = await runScript("session-start.sh", "/", env, hookInput(app));
    expect(hook.code).toBe(0);
    expect(hook.stdout).toContain(`slate item ${key}`);
    expect(hook.stdout).toContain(`${key}  Ship the importer`);
    expect(hook.stdout).toContain("In motion · app");
    expect(hook.stdout).toContain("  Parse the board file.\n  Apply it.");
    expect(hook.stdout).toContain("file docs/plan.md (plan)");

    // The status line reads the directory from its JSON input, wherever it runs.
    expect(await runScript("statusline.sh", "/", env, statusInput(app))).toMatchObject({ code: 0, stdout: `slate: ${key} · Ship the importer · In motion\n` });

    // A slate/ branch naming no item of the project: silent.
    git(app, "switch", "-q", "-c", "slate/ZZZ-9-other");
    expect(await runScript("session-start.sh", app, env, "{}")).toMatchObject({ code: 0, stdout: "" });
    expect(await runScript("statusline.sh", app, env, "{}")).toMatchObject({ code: 0, stdout: "" });
    git(app, "switch", "-q", `slate/${key}-ship-the-importer`);

    // No server: silent, exit 0, and no server started.
    await stop();
    expect(await runScript("session-start.sh", app, env, hookInput(app))).toMatchObject({ code: 0, stdout: "" });
    expect(await runScript("statusline.sh", app, env, statusInput(app))).toMatchObject({ code: 0, stdout: "" });
    expect(await health(port)).toBeNull();
  });

  it("the Stop hook names the newest tag's items that are not done, where the repository asked for it", { timeout: 120_000 }, async () => {
    const { app, key, env, port, stop } = await setup();
    const slate = (...args: string[]) =>
      new Promise<Run>((resolve) => {
        const started = Date.now();
        execFile("slate", args, { cwd: app, env: { ...env, SLATE_NO_START: "1" }, encoding: "utf8" }, (err, stdout, stderr) =>
          resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, stdout, stderr, ms: Date.now() - started }),
        );
      });
    const stopInput = (active: boolean) => JSON.stringify({ session_id: "s", hook_event_name: "Stop", stop_hook_active: active, cwd: app });
    writeFileSync(path.join(app, "f.txt"), "1\n");
    git(app, "add", ".");
    git(app, "commit", "-q", "-m", `feat: the importer\n\nslate: ${key}`);
    git(app, "tag", "v1");

    // Not asked for: silent.
    expect(await runScript("stop.sh", "/", env, stopInput(false))).toMatchObject({ code: 0, stdout: "", stderr: "" });

    git(app, "config", "slate.shippedCheck", "true");
    const told = await runScript("stop.sh", "/", env, stopInput(false));
    expect(told.code).toBe(2);
    expect(told.stdout).toBe("");
    expect(told.stderr).toContain("v1 names 1 item of app not in Done:");
    expect(told.stderr).toContain(`${key}`);
    expect(told.stderr).toContain("when v1 is out: slate shipped v1");
    // The second try of the same stop goes through, and so do later stops of that session.
    expect(await runScript("stop.sh", "/", env, stopInput(true))).toMatchObject({ code: 0, stderr: "" });
    expect(await runScript("stop.sh", "/", env, stopInput(false))).toMatchObject({ code: 0, stderr: "" });
    expect((await runScript("stop.sh", "/", env, stopInput(false).replace('"s"', '"other"'))).code).toBe(2);

    // The commands themselves, through the real entry point.
    const message = path.join(app, "MSG");
    writeFileSync(message, `fix: more\n\nslate: ${key}\n`);
    expect(await slate("hooks", "check", message)).toMatchObject({ code: 0, stderr: "" });
    writeFileSync(message, "fix: ZZZ-999 in UTF-8\n");
    const refused = await slate("hooks", "check", message);
    expect(refused.code).toBe(4);
    expect(refused.stderr).toContain("no item is named ZZZ-999 or UTF-8");
    // Its own failures are exit 1, which the hook lets through.
    expect(await slate("hooks", "check", path.join(app, "no-such-file"))).toMatchObject({ code: 1 });
    expect(await slate("shipped", "--check")).toMatchObject({ code: 3 });
    const moved = await slate("shipped");
    expect(moved.code).toBe(0);
    expect(moved.stdout).toContain(`  done        ${key}`);
    expect(await runScript("stop.sh", "/", env, stopInput(false))).toMatchObject({ code: 0, stdout: "", stderr: "" });

    // No server: silent, and a message that names something is not held back.
    await stop();
    expect(await runScript("stop.sh", "/", env, stopInput(false))).toMatchObject({ code: 0, stdout: "", stderr: "" });
    const offline = await slate("hooks", "check", message);
    expect(offline.code).toBe(0);
    expect(offline.stderr).toContain("no server running");
    expect(await health(port)).toBeNull();
  });

  it("stay silent without slate and give up on a slate that hangs", { timeout: 30_000 }, async () => {
    const repo = tempDir();
    git(repo, "init", "-q", "-b", "slate/SLT-1-x");
    const input = hookInput(repo);

    const missing = { PATH: "/usr/bin:/bin" };
    expect(await runScript("session-start.sh", repo, missing, input)).toMatchObject({ code: 0, stdout: "", stderr: "" });
    expect(await runScript("statusline.sh", repo, missing, input)).toMatchObject({ code: 0, stdout: "", stderr: "" });

    const hangs = { PATH: `${binDir("exec sleep 20")}:/usr/bin:/bin`, SLATE_HOOK_TIMEOUT: "1", SLATE_STATUS_TIMEOUT: "1" };
    for (const script of ["session-start.sh", "statusline.sh"]) {
      const run = await runScript(script, repo, hangs, input);
      expect(run).toMatchObject({ code: 0, stdout: "" });
      expect(run.ms).toBeLessThan(5000);
    }

    // The Stop hook too, in a repository that asked for it.
    git(repo, "config", "slate.shippedCheck", "true");
    const stopping = JSON.stringify({ hook_event_name: "Stop", stop_hook_active: false, cwd: repo });
    expect(await runScript("stop.sh", repo, missing, stopping)).toMatchObject({ code: 0, stdout: "", stderr: "" });
    const hung = await runScript("stop.sh", repo, hangs, stopping);
    expect(hung).toMatchObject({ code: 0, stdout: "", stderr: "" });
    expect(hung.ms).toBeLessThan(5000);

    const fails = { PATH: `${binDir("echo partial; exit 1")}:/usr/bin:/bin` };
    expect(await runScript("session-start.sh", repo, fails, input)).toMatchObject({ code: 0, stdout: "" });
    expect(await runScript("stop.sh", repo, fails, stopping)).toMatchObject({ code: 0, stdout: "", stderr: "" });
    rmSync(repo, { recursive: true, force: true });
    expect(await runScript("statusline.sh", "/", fails, input)).toMatchObject({ code: 0, stdout: "" });
  });
});

describe("/slate:work", () => {
  it("hands over to review without a commit, which move_item only takes for a done column", () => {
    const skill = readFileSync(path.join(repoRoot, "plugin/skills/work/SKILL.md"), "utf8");
    const handover = skill.split("\n").find((line) => line.includes("whose kind is `review`"));
    expect(handover).toContain("Leave `commit` out");
    expect(handover).not.toMatch(/`commit` set to/);
  });
});

describe("plugin manifests", () => {
  const json = (p: string) => JSON.parse(readFileSync(path.join(repoRoot, p), "utf8"));
  it("register the plugin in the marketplace, the MCP server, and the hook", () => {
    const market = json(".claude-plugin/marketplace.json");
    const manifest = json("plugin/.claude-plugin/plugin.json");
    expect(market.plugins).toEqual([expect.objectContaining({ name: manifest.name, source: "./plugin" })]);
    expect(market.name).toBe("slate");
    expect(json("plugin/.mcp.json").mcpServers.slate).toEqual({ command: "slate", args: ["mcp"] });
    const hook = json("plugin/hooks/hooks.json").hooks.SessionStart[0].hooks[0];
    expect(hook.command).toContain("${CLAUDE_PLUGIN_ROOT}/scripts/session-start.sh");
    expect(json("plugin/hooks/hooks.json").hooks.Stop[0].hooks[0].command).toContain("${CLAUDE_PLUGIN_ROOT}/scripts/stop.sh");
  });
});
