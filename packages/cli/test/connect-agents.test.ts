import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { readEntry } from "../src/agents.js";
import { parseCommand } from "../src/args.js";
import { type ConnectDeps, type ConnectOptions, connect } from "../src/connect.js";
import { liveLock, resolvePort } from "../src/local.js";
import { run } from "../src/run.js";
import { tempDir } from "./helpers.js";

// Each test starts several programs, slowly on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

// Stand-ins for the agents' programs, on a PATH and in a home of their own: no real agent or configuration is touched.
// Each appends its arguments to $HOME/calls and adds the server the way the real one does.
const JSON_AGENT = (file: string, skip: number) => `
if (args[1] === "--help") { console.log("Manage MCP servers: pi mcp add"); process.exit(0); }
const file = path.join(process.env.HOME, ${JSON.stringify(file)});
const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
const [command, ...rest] = args.slice(${skip}).filter((a) => a !== "--");
(data.mcpServers ??= {}).slate = { command, args: rest };
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(data));`;
const PROGRAMS: Record<string, string> = {
  slate: `console.log("slate 9.9.9\\n\\n  slate mcp");`,
  claude: JSON_AGENT(".claude.json", 5),
  gemini: JSON_AGENT(".gemini/settings.json", 5),
  copilot: JSON_AGENT(".copilot/mcp-config.json", 3),
  pi: JSON_AGENT(".pi/agent/mcp.json", 3),
  codex: `
const file = path.join(process.env.HOME, ".codex/config.toml");
const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
if (text.includes("broken")) { console.error("Error: config.toml: expected a value"); process.exit(1); }
if (args[1] === "list") {
  if (text.includes("junk")) { console.log("Name  Command"); process.exit(0); }
  console.log(JSON.stringify([...text.matchAll(/# entry (\\S+) (.*)/g)].map(([, name, words]) => {
    const [command, ...rest] = JSON.parse(words);
    return { name, enabled: true, transport: { type: "stdio", command, args: rest } };
  })));
} else {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text + "# entry slate " + JSON.stringify(args.slice(4)) + "\\n");
}`,
  opencode: `
if (args[0] === "--version") { console.log(process.env.OPENCODE_FAKE ?? "opencode v2.0.29"); process.exit(0); }
const file = path.join(process.env.HOME, ".config/opencode/opencode.jsonc");
const command = args.slice(args.indexOf("--") + 1);
fs.mkdirSync(path.dirname(file), { recursive: true });
const entry = { slate: { type: "local", command } };
fs.writeFileSync(file, JSON.stringify({ mcp: args.includes("--global") ? { servers: entry } : entry }));`,
  npx: "",
};

function machine(programs: string[], change: Partial<ConnectDeps> = {}) {
  const home = tempDir();
  const bin = path.join(home, "bin");
  mkdirSync(bin);
  for (const name of programs) {
    const file = path.join(bin, name);
    writeFileSync(
      file,
      `#!${process.execPath}\nconst fs = require("node:fs"), path = require("node:path"), args = process.argv.slice(2);\nfs.appendFileSync(path.join(process.env.HOME, "calls"), ${JSON.stringify(name)} + " " + args.join(" ") + "\\n");\n${PROGRAMS[name]}`,
    );
    chmodSync(file, 0o755);
  }
  const lines: string[] = [];
  const build = path.join(home, "packages", "cli", "dist", "bin.js");
  mkdirSync(path.dirname(build), { recursive: true });
  writeFileSync(build, "");
  const deps: ConnectDeps = { env: { HOME: home, PATH: bin }, home, run, platform: "linux", usualPort: 4848, isSlate: async () => false, bin: build, confirm: null, out: (l) => lines.push(l), ...change };
  const at = (file: string) => path.join(home, file);
  return {
    deps,
    build,
    at,
    write: (file: string, text: string) => {
      mkdirSync(path.dirname(at(file)), { recursive: true });
      writeFileSync(at(file), text);
    },
    read: (file: string) => readFileSync(at(file), "utf8"),
    json: (file: string) => JSON.parse(readFileSync(at(file), "utf8")) as Record<string, any>,
    calls: () => (existsSync(at("calls")) ? readFileSync(at("calls"), "utf8").trim().split("\n") : []).filter((c) => / add /.test(c)).sort(),
    async go(options: Partial<ConnectOptions> = {}) {
      lines.length = 0;
      const code = await connect(deps, { list: false, yes: false, dryRun: false, ...options });
      return { code, text: lines.join("\n") };
    },
  };
}

const ALL = ["slate", "claude", "codex", "gemini", "opencode", "copilot", "pi"];

describe("slate connect", () => {
  it("registers slate with every agent, and a second run changes nothing", async () => {
    const m = machine(ALL);
    m.write(".cursor/mcp.json", "");
    const first = await m.go({ yes: true });
    expect(first.text).not.toContain("not connected");
    expect(first.code).toBe(0);
    expect(m.calls()).toEqual([
      "claude mcp add --scope user slate -- slate mcp",
      "codex mcp add slate -- slate mcp",
      "copilot mcp add slate -- slate mcp",
      "gemini mcp add --scope user slate slate -- mcp",
      "opencode mcp add --global slate -- slate mcp",
      "pi mcp add slate -- slate mcp",
    ]);
    expect(m.json(".cursor/mcp.json")).toEqual({ mcpServers: { slate: { type: "stdio", command: "slate", args: ["mcp"] } } });
    expect(first.text).toContain("Claude Code only");

    const second = await m.go();
    expect(second).toMatchObject({ code: 0, text: expect.stringContaining("nothing to change") });
    expect(second.text.match(/connected: slate mcp/g)).toHaveLength(7);
    expect(m.calls()).toHaveLength(6);
    expect((await m.go({ list: true })).text.match(/ connected: /g)).toHaveLength(7);
  });

  it("shows the changes and asks: only a yes makes them", async () => {
    const questions: string[] = [];
    let answer = false;
    const m = machine(["slate", "codex"], { confirm: async (q) => (questions.push(q), answer) });
    m.write(".cursor/mcp.json", "{}");
    const no = await m.go();
    expect(no.code).toBe(1);
    expect(no.text).toContain("will run: codex mcp add slate -- slate mcp");
    expect(no.text).toContain(`will add to ${m.at(".cursor/mcp.json")}`);
    expect(questions).toEqual(["Make these 2 changes? [y/N] "]);
    expect([m.calls(), m.read(".cursor/mcp.json")]).toEqual([[], "{}"]);
    answer = true;
    expect((await m.go()).code).toBe(0);
    expect(m.calls()).toHaveLength(1);
  });

  it("changes nothing without a terminal, with --dry-run or with --list", async () => {
    const m = machine(ALL);
    m.write(".cursor/mcp.json", "{}");
    const silent = await m.go();
    expect(silent.code).toBe(1);
    expect(silent.text).toContain("with --yes");
    expect((await m.go({ dryRun: true })).code).toBe(0);
    const list = await m.go({ list: true });
    expect(list.text).toMatch(/Cursor +not connected/);
    expect(m.calls()).toEqual([]);
    expect(readdirSync(m.at("")).sort()).toEqual([".cursor", "bin", "calls", "packages"]);
  });

  it("carries a port asked for as one word", async () => {
    const m = machine(["slate", "claude"]);
    m.write(".cursor/argv.json", "{}");
    await m.go({ yes: true, port: 4870 });
    expect(m.calls()).toEqual(["claude mcp add --scope user slate -- slate mcp --port=4870"]);
    expect(m.json(".cursor/mcp.json").mcpServers.slate.args).toEqual(["mcp", "--port=4870"]);
    // Without a port asked for, any port is connected; another one is a difference to point out.
    expect((await m.go()).code).toBe(0);
    const other = await m.go({ yes: true, port: 4999 });
    expect(other.code).toBe(1);
    expect(other.text).toContain("it has slate on port 4870, not 4999, as slate, which runs: slate mcp --port=4870");
    expect(other.text).toMatch(/claude mcp remove --scope user slate\n +slate connect --port 4999/);
    expect(m.calls()).toHaveLength(1);
  });

  it("leaves an entry named slate that runs something else, and says so", async () => {
    const m = machine(["slate", "claude"]);
    const text = `{"mcpServers":{"slate":{"command":"/opt/slate-cms","args":["serve"]}}}`;
    m.write(".claude.json", text);
    const got = await m.go({ yes: true });
    expect(got.code).toBe(1);
    expect(got.text).toContain("which runs: /opt/slate-cms serve");
    expect(got.text).toContain("claude mcp remove --scope user slate");
    expect([m.read(".claude.json"), m.calls()]).toEqual([text, []]);
  });

  it("does not add a second copy beside the Claude Code plugin", async () => {
    const m = machine(["slate", "claude"]);
    m.write(".claude/plugins/installed_plugins.json", JSON.stringify({ version: 2, plugins: { "slate@slate": [{ scope: "user" }] } }));
    const got = await m.go({ yes: true });
    expect(got).toMatchObject({ code: 0, text: expect.stringContaining("connected: the Slate plugin") });
    m.write(".claude/settings.json", JSON.stringify({ enabledPlugins: { "slate@slate": false } }));
    m.write(".claude.json", JSON.stringify({ mcpServers: { slate: { command: "slate", args: ["mcp"] } } }));
    // Turned off, the plugin brings nothing, and the entry added by hand is what connects.
    expect((await m.go({ yes: true })).text).toContain("connected: slate mcp");
    m.write(".claude/settings.json", "{}");
    expect((await m.go({ yes: true })).text).toContain("one is enough");
    m.write(".claude/settings.json", JSON.stringify({ enabledPlugins: { "slate@slate": false } }));
    m.write(".claude.json", "{}");
    const off = await m.go({ yes: true });
    expect(off.text).toMatch(/Claude Code +not connected: the Slate plugin is installed and turned off/);
    expect(off.code).toBe(0);
    expect(m.calls()).toEqual([]);
  });

  it("says when the Claude Code plugin goes to another port than the one asked for", async () => {
    const m = machine(["slate", "claude"]);
    m.write(".claude/plugins/installed_plugins.json", JSON.stringify({ version: 2, plugins: { "slate@slate": [{ scope: "user" }] } }));
    const other = await m.go({ yes: true, port: 4870 });
    expect(other.code).toBe(1);
    expect(other.text).toMatch(/Claude Code +not connected: the Slate plugin connects it to port 4848, not 4870/);
    expect(other.text).toContain("slate service install --port 4870");
    // slate runs there.
    m.deps.usualPort = 4870;
    expect(await m.go({ yes: true, port: 4870 })).toMatchObject({ code: 0, text: expect.stringContaining("connected: the Slate plugin") });
    expect((await m.go({ yes: true, port: 4848 })).code).toBe(1);
    // By hand, with the plugin still on, and then off.
    m.deps.usualPort = 4848;
    m.write(".claude.json", JSON.stringify({ mcpServers: { slate: { command: "slate", args: ["mcp", "--port=4870"] } } }));
    expect(await m.go({ port: 4870 })).toMatchObject({ code: 0, text: expect.stringContaining("the Slate plugin is on too, and goes to port 4848") });
    m.write(".claude/settings.json", JSON.stringify({ enabledPlugins: { "slate@slate": false } }));
    const hand = await m.go({ port: 4870 });
    expect(hand.text).toContain("connected: slate mcp --port=4870");
    expect(hand.text).not.toContain("plugin is on");
    m.write(".claude.json", "{}");
    expect((await m.go({ yes: true, port: 4870 })).text).toContain("not connected: the Slate plugin is installed and turned off");
    expect(m.calls()).toEqual([]);
  });

  it("gives the commands in an order that works when an entry added by hand is in the way too", async () => {
    const m = machine(["slate", "claude"]);
    m.write(".claude/plugins/installed_plugins.json", JSON.stringify({ version: 2, plugins: { "slate@slate": [{ scope: "user" }] } }));
    m.write(".claude.json", JSON.stringify({ mcpServers: { slate: { command: "slate", args: ["mcp"] }, board: { command: "slate", args: ["mcp", "--port=4880"] } } }));
    const got = await m.go({ yes: true, port: 4870 });
    expect(got.code).toBe(1);
    expect(got.text).toContain("it also has a server named slate, which runs: slate mcp\n");
    const printed = got.text.split("\n").map((l) => l.trim());
    const at = printed.indexOf("claude mcp remove --scope user slate");
    expect(printed.slice(at, at + 4)).toEqual([
      "claude mcp remove --scope user slate",
      "claude mcp remove --scope user board",
      "claude plugin disable slate@slate --scope user",
      "claude mcp add --scope user slate -- slate mcp --port=4870",
    ]);
    // On the plugin's port, the other one is only one too many.
    m.deps.usualPort = 4870;
    m.write(".claude.json", JSON.stringify({ mcpServers: { board: { command: "slate", args: ["mcp", "--port=4880"] } } }));
    expect(await m.go({ port: 4870 })).toMatchObject({ code: 0, text: expect.stringContaining("one is enough: claude mcp remove --scope user board") });
    expect(m.calls()).toEqual([]);
  });

  it.each(["project", "local"])("connects the user when the plugin is only there with %s scope", async (scope) => {
    const plugin = JSON.stringify({ version: 2, plugins: { "slate@slate": [{ scope, projectPath: "/code/app" }] } });
    for (const port of [undefined, 4870]) {
      const m = machine(["slate", "claude"]);
      m.write(".claude/plugins/installed_plugins.json", plugin);
      const options = port === undefined ? {} : { port };
      const note = `the Slate plugin is installed only in /code/app${port === undefined ? "" : ", and goes to port 4848 there"}\n`;
      const got = await m.go({ yes: true, ...options });
      expect(got.code).toBe(0);
      expect(got.text).toContain(note);
      expect(m.calls()).toEqual([`claude mcp add --scope user slate -- slate mcp${port === undefined ? "" : " --port=4870"}`]);
      const again = await m.go(options);
      expect(again.text).toContain("connected: slate mcp");
      expect(again.text).toContain(note);
      // The user's own entry is judged as without a plugin.
      expect((await m.go({ yes: true, port: 4999 })).text).toContain("not connected: it has slate on port");
    }
  });

  it.each([
    ["Claude Code", "claude", ".claude.json", "claude mcp remove --scope user board"],
    ["Codex", "codex", ".codex/config.toml", "codex mcp remove board"],
    ["Gemini CLI", "gemini", ".gemini/settings.json", "gemini mcp remove --scope user board"],
    ["Cursor", "", ".cursor/mcp.json", `delete "board" from the file`],
    ["opencode", "opencode", ".config/opencode/opencode.json", `delete "board" from the file`],
    ["GitHub Copilot CLI", "copilot", ".copilot/mcp-config.json", "copilot mcp remove board"],
    ["Pi", "pi", ".pi/agent/mcp.json", "pi mcp remove board"],
  ])("does not add slate beside one on another port, whatever its name: %s", async (name, bin, file, remove) => {
    const m = machine(["slate", ...(bin ? [bin] : [])], { isSlate: async (port) => port === 4871 });
    const has = (servers: Record<string, unknown>) =>
      m.write(file, bin === "codex" ? Object.entries(servers).map(([n, s]) => `# entry ${n} ${JSON.stringify([(s as any).command, ...(s as any).args])}\n`).join("") : JSON.stringify({ [bin === "opencode" ? "mcp" : "mcpServers"]: servers }));
    const board = { command: "slate", args: ["mcp", "--port=4870"] };
    has({ board });
    const before = m.read(file);
    const got = await m.go({ yes: true, port: 4880 });
    expect(got.code).toBe(1);
    expect(got.text).toContain(`  ${name.padEnd(20)}not connected: it has slate on port 4870, not 4880, as board, which runs: slate mcp --port=4870`);
    expect(got.text).toMatch(new RegExp(`${remove}\\n +slate connect --port 4880\\n`));
    expect([m.read(file), m.calls()]).toEqual([before, []]);
    // One on the port is enough.
    has({ board, other: { command: "slate", args: ["mcp", "--port=4880"] } });
    expect((await m.go({ port: 4880 })).text).toContain(`connected: as "other", slate mcp --port=4880`);
    if (bin === "codex") return;
    // A URL is slate when it answers as slate.
    has({ web: { url: "http://127.0.0.1:4871/mcp" } });
    expect((await m.go({ port: 4880 })).text).toContain("it has slate on port 4871, not 4880, as web");
    has({ figma: { url: "http://127.0.0.1:3845/mcp" } });
    expect((await m.go({ dryRun: true, port: 4880 })).code).toBe(0);
    // Another tool on the very port asked for is not slate, unless it is called slate.
    expect((await m.go({ dryRun: true, port: 3845 })).text).not.toContain("connected: as");
    has({ slate: { url: "http://127.0.0.1:3845/mcp" } });
    expect((await m.go({ port: 3845 })).text).toContain("connected: http://127.0.0.1:3845/mcp");
  });

  it.each([
    ["Claude Code", "claude", ".claude.json", "mcpServers", "env"],
    ["Cursor", "", ".cursor/mcp.json", "mcpServers", "env"],
    ["opencode", "opencode", ".config/opencode/opencode.json", "mcp", "environment"],
  ])("follows a SLATE_PORT in the entry's own environment, after a running server: %s", async (_name, bin, file, group, env) => {
    const m = machine(["slate", ...(bin ? [bin] : [])]);
    m.write(file, JSON.stringify({ [group]: { slate: { command: "slate", args: ["mcp"], [env]: { SLATE_PORT: "4999" } } } }));
    expect(await m.go({ port: 4999 })).toMatchObject({ code: 0, text: expect.stringContaining("connected: SLATE_PORT=4999 slate mcp") });
    expect(await m.go({ port: 4848 })).toMatchObject({ code: 1, text: expect.stringContaining("it has slate on port 4999, not 4848") });
    m.deps.running = true;
    expect((await m.go({ port: 4848 })).code).toBe(0);
    expect((await m.go({ port: 4999 })).code).toBe(1);
    // Its own --port comes before both.
    m.write(file, JSON.stringify({ [group]: { slate: { command: "slate", args: ["mcp", "--port=4870"], [env]: { SLATE_PORT: "4999" } } } }));
    expect((await m.go({ port: 4870 })).code).toBe(0);
  });

  it("does not let an entry that is turned off stand in the way, or hide one that is on", async () => {
    const m = machine(["slate"]);
    const old = { command: "slate", args: ["mcp", "--port=4870"], disabled: true };
    m.write(".cursor/mcp.json", JSON.stringify({ mcpServers: { old, board: { command: "slate", args: ["mcp"] } } }));
    expect((await m.go()).text).toContain(`connected: as "board", slate mcp`);
    m.write(".cursor/mcp.json", JSON.stringify({ mcpServers: { old } }));
    expect((await m.go({ yes: true, port: 4880 })).code).toBe(0);
    expect(m.json(".cursor/mcp.json").mcpServers.slate.args).toEqual(["mcp", "--port=4880"]);
    // The name is taken all the same.
    m.write(".cursor/mcp.json", JSON.stringify({ mcpServers: { slate: old } }));
    expect((await m.go({ yes: true, port: 4880 })).code).toBe(1);
  });

  it("keeps a Cursor file's comments, permissions and a copy of it", async () => {
    const m = machine(["slate"]);
    const text = `{\n  // my servers\n  "mcpServers": {\n    "db": { "command": "db", "env": { "TOKEN": "t" } }, // keep\n  }\n}\n`;
    m.write(".cursor/mcp.json", text);
    chmodSync(m.at(".cursor/mcp.json"), 0o600);
    expect((await m.go({ yes: true })).code).toBe(0);
    expect(m.read(".cursor/mcp.json")).toContain(`"db": { "command": "db", "env": { "TOKEN": "t" } }, // keep\n    "slate": {`);
    expect(m.read(".cursor/mcp.json.slate-backup")).toBe(text);
    for (const f of [".cursor/mcp.json", ".cursor/mcp.json.slate-backup"]) expect(statSync(m.at(f)).mode & 0o777).toBe(0o600);
  });

  it("does not touch a file it cannot parse, and gives the lines to add", async () => {
    const m = machine(["slate", "gemini", "codex"]);
    m.write(".cursor/mcp.json", `{ "mcpServers": `);
    m.write(".gemini/settings.json", "nonsense");
    m.write(".codex/config.toml", "broken");
    const got = await m.go({ yes: true });
    expect(got.code).toBe(1);
    expect(got.text.match(/to add it by hand/g)).toHaveLength(3);
    expect(got.text).toContain(`{ "mcpServers": { "slate": { "type": "stdio", "command": "slate", "args": ["mcp"] } } }`);
    expect(got.text).toContain("[mcp_servers.slate]");
    expect([m.read(".cursor/mcp.json"), m.read(".gemini/settings.json"), m.calls()]).toEqual([`{ "mcpServers": `, "nonsense", []]);
  });

  it("leaves comments to the user where the agent's command would drop them", async () => {
    const m = machine(["slate", "copilot", "pi"]);
    m.write(".copilot/mcp-config.json", "{ /* mine */ }");
    m.write(".pi/agent/mcp.json", "{ // mine\n }");
    const got = await m.go({ yes: true });
    expect(got.text.match(/has comments or trailing commas/g)).toHaveLength(2);
    expect(m.calls()).toEqual([]);
  });

  it("copies a file before an agent's command changes it, and says when the command failed", async () => {
    const m = machine(["slate", "claude", "pi"]);
    m.write(".claude.json", `{"numStartups":3}`);
    m.write(".pi/agent/mcp.json", `{"z":1}`);
    writeFileSync(m.at("bin/pi"), `#!${process.execPath}\nif (process.argv[3] === "--help") console.log("pi mcp add"); else { console.error("\\x1b[31mdisk full\\x1b[0m"); process.exit(1); }`);
    const got = await m.go({ yes: true });
    expect(got.code).toBe(1);
    expect(got.text).toMatch(/Pi +not connected: disk full$/m);
    expect(m.read(".claude.json.slate-backup")).toBe(`{"numStartups":3}`);
    expect(m.json(".claude.json").numStartups).toBe(3);
    expect(readdirSync(m.at(".pi/agent"))).toEqual(["mcp.json"]);
  });

  it("does not replace an entry made while it was asking", async () => {
    const m = machine(["slate", "pi"], { confirm: async () => (m.write(".pi/agent/mcp.json", `{"mcpServers":{"slate":{"command":"mine"}}}`), true) });
    const got = await m.go();
    expect(got.code).toBe(1);
    expect(got.text).toContain("changed in the meantime");
    expect(m.calls()).toEqual([]);
  });

  it("speaks to opencode 1 without --global", async () => {
    const m = machine(["slate", "opencode"]);
    m.deps.env.OPENCODE_FAKE = "1.19.6";
    expect((await m.go({ yes: true })).code).toBe(0);
    expect(m.calls()).toEqual(["opencode mcp add slate -- slate mcp"]);
  });

  it("names the file each opencode makes", async () => {
    const m = machine(["slate", "opencode"]);
    expect((await m.go()).text).toContain("creates " + m.at(".config/opencode/opencode.json") + "\n");
    m.deps.env.OPENCODE_FAKE = "1.19.6";
    expect((await m.go()).text).toContain("creates " + m.at(".config/opencode/opencode.jsonc") + "\n");
  });

  it.each([
    ["Claude Code", "claude", ".claude.json", "mcpServers", "url"],
    ["Gemini CLI", "gemini", ".gemini/settings.json", "mcpServers", "httpUrl"],
    ["Cursor", "", ".cursor/mcp.json", "mcpServers", "url"],
    ["opencode", "opencode", ".config/opencode/opencode.json", "mcp", "url"],
    ["GitHub Copilot CLI", "copilot", ".copilot/mcp-config.json", "mcpServers", "url"],
    ["Pi", "pi", ".pi/agent/mcp.json", "mcpServers", "url"],
  ])("does not take another local MCP server for slate: %s", async (name, bin, file, group, key) => {
    const asked: number[] = [];
    let slate = false;
    const m = machine(["slate", ...(bin ? [bin] : [])], { isSlate: async (port) => (asked.push(port), slate) });
    const has = (url: string, called = "figma") => m.write(file, JSON.stringify({ [group]: { [called]: { [key]: url } } }));
    const row = async (options = {}) => (await m.go({ list: true, ...options })).text.split("\n").find((l) => l.startsWith(`  ${name} `));
    has("http://127.0.0.1:3845/mcp");
    expect(await row()).toMatch(/ not connected$/);
    expect(asked).toEqual([3845]);
    has("http://127.0.0.1:3845/mcp", "slate");
    expect(await row()).toContain("not connected: it already has a server named slate");
    // Its own port, one that answers as slate, and the one asked for when it is called slate.
    has("http://localhost:4848/mcp");
    expect(await row()).toContain(" connected: ");
    has("http://localhost:4870/mcp", "slate");
    expect(await row({ port: 4870 })).toContain(" connected: ");
    has("http://localhost:4870/mcp");
    expect(await row({ port: 4870 })).toMatch(/ not connected$/);
    expect(await row({ port: 4848 })).toMatch(/ not connected$/);
    // The running server's port is only a number in a file until it answers; the service's was set by the user.
    m.deps.usualPort = 4870;
    expect(await row()).toMatch(/ not connected$/);
    m.deps.servicePort = 4870;
    expect(await row()).toContain(" connected: ");
    m.deps.usualPort = 4848;
    delete m.deps.servicePort;
    slate = true;
    expect(await row()).toContain(" connected: ");
  });

  it("finds slate in Codex under another name, and does not guess at an answer it cannot read", async () => {
    const m = machine(["slate", "codex"]);
    m.write(".codex/config.toml", `# entry docs ["docs","mcp"]\n# entry board ["slate","mcp"]\n`);
    expect((await m.go({ yes: true })).text).toContain(`connected: as "board", slate mcp`);
    m.write(".codex/config.toml", "junk");
    const junk = await m.go({ yes: true });
    expect(junk).toMatchObject({ code: 1, text: expect.stringContaining("did not answer with a list of servers") });
    expect(junk.text).toContain("[mcp_servers.slate]");
    writeFileSync(m.at("bin/codex"), `#!${process.execPath}\nconsole.error("error: unexpected argument '--json' found"); process.exit(2);`);
    expect((await m.go({ yes: true })).text).toContain("unexpected argument '--json'");
    expect(m.calls()).toEqual([]);
  });

  it("writes down the default port too when it is asked for", async () => {
    const m = machine(["slate", "claude"], { usualPort: 4870 });
    m.write(".claude.json", JSON.stringify({ mcpServers: { slate: { command: "slate", args: ["mcp"] } } }));
    // Without a port the entry goes where slate runs, here on another port than the default.
    expect((await m.go({ port: 4870 })).text).toContain("connected: slate mcp");
    expect((await m.go({ port: 4848 })).text).toContain("not connected: it has slate on port 4870, not 4848");
    m.write(".claude.json", "{}");
    expect((await m.go({ port: 4848, yes: true })).code).toBe(0);
    expect(m.calls()).toEqual(["claude mcp add --scope user slate -- slate mcp --port=4848"]);
    expect((await m.go({ port: 4848 })).text).toContain("nothing to change");
  });

  it("does not take another program called pi or copilot for the agent", async () => {
    const m = machine(["slate"]);
    for (const name of ["pi", "copilot"]) writeFileSync(m.at(`bin/${name}`), "#!/bin/sh\necho 3.14159\n", { mode: 0o755 });
    expect((await m.go({ yes: true })).text).toContain("no coding agent found");
    m.write(".pi/agent/settings.json", "{}");
    expect((await m.go({ yes: true })).text).toContain("the pi on your PATH is another program");
  });

  it("stops while it looks for agents too", async () => {
    const m = machine(["slate"]);
    writeFileSync(m.at("bin/codex"), `#!${process.execPath}\nrequire("node:fs").writeFileSync(process.env.HOME + "/pid", String(process.pid)); setInterval(() => {}, 1000);`, { mode: 0o755 });
    const going = m.go({ yes: true });
    await vi.waitFor(() => expect(existsSync(m.at("pid")) && m.read("pid")).toBeTruthy(), { timeout: 10_000 });
    process.emit("SIGINT");
    expect(await going).toEqual({ code: 130, text: "" });
    expect(() => process.kill(Number(m.read("pid")), 0)).toThrow();
  });

  it("does not run an agent's command on a file its owner made read-only", async () => {
    const m = machine(["slate", "claude"]);
    m.write(".claude.json", "{}");
    chmodSync(m.at(".claude.json"), 0o444);
    const got = await m.go({ yes: true });
    expect(got).toMatchObject({ code: 1, text: expect.stringContaining("cannot change") });
    expect(got.text).not.toContain("Start a new session");
    expect(m.calls()).toEqual([]);
  });

  it("stops the agent's program on Ctrl-C and leaves no copy of an unchanged file", async () => {
    const m = machine(["slate", "claude", "gemini"]);
    m.write(".claude.json", "{}");
    writeFileSync(m.at("bin/claude"), `#!${process.execPath}\nrequire("node:fs").writeFileSync(process.env.HOME + "/pid", String(process.pid)); setInterval(() => {}, 1000);`);
    const before = process.listenerCount("SIGINT");
    const going = m.go({ yes: true });
    await vi.waitFor(() => expect(existsSync(m.at("pid")) && m.read("pid")).toBeTruthy(), { timeout: 10_000 });
    process.emit("SIGINT");
    const got = await going;
    expect(got).toMatchObject({ code: 130, text: expect.stringContaining("not connected: stopped") });
    expect(() => process.kill(Number(m.read("pid")), 0)).toThrow();
    expect(readdirSync(m.at("")).filter((f) => f.includes("backup"))).toEqual([]);
    expect(m.calls()).toEqual([]);
    expect(process.listenerCount("SIGINT")).toBe(before);
  });

  it("registers a command that is still there when the agent runs it", async () => {
    // Through npx, whose own folder is on PATH only for now.
    const npx = machine(["claude", "npx"]);
    const cache = path.join(npx.at("_npx"), "abc", "node_modules");
    mkdirSync(path.join(cache, ".bin"), { recursive: true });
    writeFileSync(path.join(cache, ".bin", "slate"), "#!/bin/sh\necho 'slate 1 slate mcp'\n", { mode: 0o755 });
    npx.deps.env.PATH = `${path.join(cache, ".bin")}:${npx.deps.env.PATH}`;
    npx.deps.bin = path.join(cache, "slateboard", "dist", "bin.js");
    expect((await npx.go({ yes: true })).text).toContain("npm i -g slateboard");
    expect(npx.calls()).toEqual(["claude mcp add --scope user slate -- npx -y slateboard mcp"]);
    expect((await npx.go()).text).toContain("connected: npx -y slateboard mcp");

    // Not on PATH, or another program there: this very build.
    const build = machine(["slate", "claude"]);
    writeFileSync(build.at("bin/slate"), "#!/bin/sh\necho 'a CMS'\n");
    await build.go({ yes: true });
    expect(build.calls()).toEqual([`claude mcp add --scope user slate -- ${process.execPath} ${build.build} mcp`]);
    expect((await build.go()).text).toContain("nothing to change");
  });

  it("says what to do for a folder without its program, and when there is no agent at all", async () => {
    const m = machine(["slate"]);
    const none = await m.go({ yes: true });
    expect(none).toMatchObject({ code: 1, text: expect.stringContaining("no coding agent found") });
    m.write(".codex/config.toml", "");
    const got = await m.go({ yes: true });
    expect(got).toMatchObject({ code: 0, text: expect.stringContaining("codex is not on your PATH") });
  });

  it("follows the variables that move an agent's configuration", async () => {
    const m = machine(["slate", "claude"]);
    m.deps.env.CLAUDE_CONFIG_DIR = m.at("work");
    m.write("work/.claude.json", JSON.stringify({ mcpServers: { board: { command: "slate", args: ["mcp"] } } }));
    expect((await m.go()).text).toContain(`connected: as "board", slate mcp`);
  });

  it("is for macOS and Linux", async () => {
    await expect(machine(["slate"], { platform: "win32" }).go()).rejects.toThrow(/macOS and Linux/);
  });
});

describe("where slate mcp goes without a port", () => {
  it("is the running server first, then the service, then the default; SLATE_PORT is this shell's", async () => {
    const dir = tempDir();
    process.env.SLATE_HOME = dir;
    process.env.SLATE_PORT = "4999";
    expect(resolvePort(undefined, 4870, {})).toBe(4870);
    expect(resolvePort(undefined, undefined, {})).toBe(4848);
    writeFileSync(path.join(dir, "server.lock"), JSON.stringify({ pid: process.pid, port: 4871 }));
    expect(resolvePort(undefined, 4870, {})).toBe(4871);

    // Junk in the lock file stops nothing.
    writeFileSync(path.join(dir, "server.lock"), JSON.stringify({ pid: process.pid, port: "x" }));
    expect(resolvePort("4872", undefined, {})).toBe(4872);
    expect(resolvePort(undefined, 4870, {})).toBe(4870);
    expect(liveLock()).toBeNull();
    writeFileSync(path.join(dir, "server.lock"), "null");
    expect(liveLock()).toBeNull();
    writeFileSync(path.join(dir, "server.lock"), JSON.stringify({ pid: process.pid, port: 4871 }));

    // `slate start --port 4871`, `slate connect`, then the command the banner gives: connected. The default is not.
    const m = machine(["slate", "claude"], { usualPort: resolvePort(undefined, 4870, {}) });
    expect((await m.go({ yes: true })).code).toBe(0);
    expect(await m.go({ port: 4871 })).toMatchObject({ code: 0, text: expect.stringContaining("connected: slate mcp") });
    const other = await m.go({ port: 4848 });
    expect(other).toMatchObject({ code: 1, text: expect.stringContaining("not connected: it has slate on port 4871, not 4848") });
  });
});

describe("reading an entry", () => {
  it.each([
    [{ command: "slate", args: ["mcp"] }, "slate", undefined],
    [{ command: "slate", args: ["mcp", "--port", "4870"] }, "slate", 4870],
    [{ command: ["slate", "mcp", "--port", 4870] }, "slate", 4870],
    [{ command: "npx", args: ["-y", "slateboard@latest", "mcp"] }, "slate", undefined],
    [{ url: "http://127.0.0.1:4848/mcp" }, "local", 4848],
    [{ httpUrl: "http://localhost:4870/mcp" }, "local", 4870],
    [{ url: "https://slate.example.com/mcp" }, "other", undefined],
    [{ command: "/gone/bin/slate", args: ["mcp"] }, "other", undefined],
    [{ command: "translate", args: ["mcp"] }, "other", undefined],
    [{ command: "slate", args: ["serve"] }, "other", undefined],
    ["slate mcp", "other", undefined],
  ])("%j", (entry, kind, port) => {
    expect(readEntry(entry)).toMatchObject({ kind });
    expect(readEntry(entry).port).toBe(port);
  });
});

describe("its arguments", () => {
  it("takes one of --list, --dry-run and --yes", () => {
    expect(parseCommand(["connect", "-y", "--port", "4870"])).toEqual({ name: "connect", list: false, yes: true, dryRun: false, port: "4870" });
    expect(() => parseCommand(["connect", "--list", "--yes"])).toThrow(/one of/);
    expect(() => parseCommand(["connect", "codex"])).toThrow(/usage/);
  });
});
