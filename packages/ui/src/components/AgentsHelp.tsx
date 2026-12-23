import { useQuery } from "@tanstack/react-query";
import { Check, ChevronRight, Circle, Plug, Search, Terminal } from "lucide-react";
import { useMemo, useState } from "react";
import { type AgentsInfo, api } from "../api";
import { connectAllCommand, mcpHttpUrl, mcpServersJson, serverPort } from "../connect";
import { keys } from "../queries";
import { CodeLine } from "./ConnectAgent";
import styles from "./Settings.module.css";

/** The plugin's slash commands (plugin/skills): Claude Code offers them once the plugin is installed. */
const SKILLS = [
  { command: "/slate:work", args: "[item]", what: "Takes an item (SLT-42, 42, or the next one) from the board to a commit: branches, reads its spec, implements, commits with its key and moves it to review." },
  { command: "/slate:arch", args: "[refresh]", what: "Maps the repository's architecture: regenerates the fact graph and views, then has agents name and group the components." },
];

const GROUPS: { label: string; test: RegExp }[] = [
  { label: "Workspaces", test: /workspace/ },
  { label: "Artifacts", test: /artifact|focus/ },
  { label: "Projects and boards", test: /project|board|overview|context|statuses|todos/ },
  { label: "Items", test: /./ },
];

type Access = "all" | "read" | "write" | "destructive";
const ACCESS: [Access, string][] = [
  ["all", "All tools"],
  ["read", "Read only"],
  ["write", "Can write"],
  ["destructive", "Destructive"],
];

type Method = "Claude Code" | "CLI" | "JSON" | "HTTP";
const METHODS: Method[] = ["Claude Code", "CLI", "JSON", "HTTP"];
const PLUGIN = "/plugin marketplace add amenophis1er/slate\n/plugin install slate@slate";
const REMOVE = "claude mcp remove slate";

function Status({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span className={on ? styles.on : styles.off}>
      {on ? <Check aria-hidden /> : <Circle aria-hidden />} {children}
    </span>
  );
}

/** One way to connect, with its real configuration for this server. */
function Setup({ claude, port }: { claude: AgentsInfo["claude"]; port: number }) {
  const [method, setMethod] = useState<Method>("Claude Code");
  const options: Record<Method, [string, string, string, string]> = {
    "Claude Code": [
      "Install the Slate plugin",
      "Run these commands in Claude Code. The plugin brings the MCP server, the /slate:work and /slate:arch slash commands, and the item on your branch at session start.",
      PLUGIN,
      "plugin install",
    ],
    CLI: [
      "Connect every agent",
      "Run this in a terminal. It finds the agents on this machine (Claude Code, Codex, Gemini CLI, Cursor and others), shows what it will change and asks first. They get the MCP server; the slash commands come with the Claude Code plugin.",
      connectAllCommand(port),
      "command",
    ],
    JSON: ["Configure a stdio client", "Merge the Slate entry into your client’s existing MCP configuration.", JSON.stringify(JSON.parse(mcpServersJson(port)), null, 2), "config"],
    HTTP: [
      "Connect to the local endpoint",
      "Use this endpoint in a client that supports streamable HTTP. Slate must be running on the same machine.",
      mcpHttpUrl(window.location, port),
      "URL",
    ],
  };
  const [title, help, text, label] = options[method];
  return (
    <div className="st-settings-grid">
      <div>
        <h2>
          <Plug aria-hidden />
          Connection setup
        </h2>
        <div className="st-method" role="group" aria-label="Connection method">
          {METHODS.map((m) => (
            <button key={m} type="button" aria-pressed={m === method} onClick={() => setMethod(m)}>
              {m}
            </button>
          ))}
        </div>
        <h3>{title}</h3>
        <p>{help}</p>
        <CodeLine key={method} text={text} label={label} />
        {claude.plugin && claude.mcp && (
          <p role="status">
            slate is also added by hand, so Claude Code lists its tools twice. Remove that one: <code>{REMOVE}</code>
          </p>
        )}
        {!claude.plugin && claude.mcp && method === "Claude Code" && (
          <p className="st-artifact-note">
            Then remove the server you added by hand, so the tools are not listed twice: <code>{REMOVE}</code>
          </p>
        )}
      </div>
      <div className="st-aside-note">
        <h2>
          <Terminal aria-hidden />
          Claude Code
        </h2>
        <div className="st-pref-line">
          Plugin
          <Status on={claude.plugin}>{claude.plugin ? "Installed" : "Not installed"}</Status>
        </div>
        <div className="st-pref-line">
          MCP server
          <Status on={claude.plugin || claude.mcp}>{claude.plugin ? "Through the plugin" : claude.mcp ? "Added at user scope" : "Not added"}</Status>
        </div>
        <h3>Check the connection</h3>
        <p>Open your project directory in the client, then ask the agent to list your Slate workspaces.</p>
        <div className="st-sample-prompt">“List my Slate workspaces and the projects in each one.”</div>
        <p>Use one connection method per client to avoid duplicate tools.</p>
      </div>
    </div>
  );
}

/** What an agent can do with slate, and how to connect one. */
export function AgentsHelp() {
  const info = useQuery({ queryKey: keys.agents, queryFn: api.agents, staleTime: 30_000 });
  const health = useQuery({ queryKey: keys.health, queryFn: api.health, staleTime: 60_000 });
  const [filter, setFilter] = useState("");
  const [access, setAccess] = useState<Access>("all");
  const port = serverPort(window.location, health.data);
  const prefix = info.data?.claude.plugin ? "/mcp__plugin_slate_slate__" : "/mcp__slate__";

  const { groups, shown } = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const tools = (info.data?.tools ?? []).filter(
      (t) =>
        (!q || t.name.includes(q.replace(/\s+/g, "_")) || t.description.toLowerCase().includes(q)) &&
        (access === "all" || (access === "read" ? t.readOnly : access === "destructive" ? t.destructive : !t.readOnly)),
    );
    const taken = new Set<string>();
    const groups = GROUPS.map((g) => {
      const list = tools.filter((t) => !taken.has(t.name) && g.test.test(t.name));
      for (const t of list) taken.add(t.name);
      return { label: g.label, tools: list.sort((a, b) => a.name.localeCompare(b.name)) };
    }).filter((g) => g.tools.length > 0);
    return { groups, shown: tools.length };
  }, [info.data, filter, access]);

  if (info.error) return <p role="alert">The server did not say what it offers agents.</p>;
  if (!info.data) return null;
  const { claude, prompts, tools } = info.data;

  return (
    <>
      <Setup claude={claude} port={port} />

      <div role="region" aria-label="MCP tools">
        <div className="st-tool-top">
          <h2>
            MCP tools{" "}
            <code>
              {shown} / {tools.length}
            </code>
          </h2>
          <label>
            <Search aria-hidden />
            <input type="search" value={filter} aria-label="Filter tools" placeholder="Filter tools" onChange={(e) => setFilter(e.target.value)} />
          </label>
          <select value={access} aria-label="Tool access filter" onChange={(e) => setAccess(e.target.value as Access)}>
            {ACCESS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <p className="st-artifact-note">Agents call these for you: ask in your own words, as in “add a card for the login bug” or “what should I pick up next?”.</p>
        {groups.length === 0 && <p>No matching tools.</p>}
        {groups.map((g) => (
          <div key={g.label}>
            <h3>{g.label}</h3>
            {g.tools.map((t) => (
              <details key={t.name}>
                <summary>
                  <ChevronRight aria-hidden />
                  <code>{t.name}</code>
                  <small className={t.destructive ? "st-high-priority" : ""}>{t.destructive ? "Destructive" : t.readOnly ? "Read only" : "Can write"}</small>
                </summary>
                <p>{t.description}</p>
              </details>
            ))}
          </div>
        ))}
      </div>

      <div role="region" aria-label="Slash commands">
        <h2>Slash commands</h2>
        <p className="st-artifact-note">Type these in Claude Code.{claude.plugin ? "" : " The slate: ones come with the plugin."}</p>
        {SKILLS.map((s) => (
          <details key={s.command}>
            <summary>
              <ChevronRight aria-hidden />
              <code>{s.command}</code>
              <small>{s.args}</small>
            </summary>
            <p>{s.what}</p>
          </details>
        ))}
        {prompts.map((p) => (
          <details key={p.name}>
            <summary>
              <ChevronRight aria-hidden />
              <code>
                {prefix}
                {p.name}
              </code>
              <small>{p.args.join(" ")}</small>
            </summary>
            <p>
              {p.title}: {p.description}
            </p>
          </details>
        ))}
      </div>
    </>
  );
}
