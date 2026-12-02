import { useQuery } from "@tanstack/react-query";
import { Check, Circle } from "lucide-react";
import { useMemo, useState } from "react";
import { type AgentsInfo, api } from "../api";
import { connectCommand, serverPort } from "../connect";
import { keys } from "../queries";
import { CodeLine, ConnectAgent } from "./ConnectAgent";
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

/** A tool's first sentence: the rest is for the agent. */
const lead = (description: string) => description.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? description;

function Status({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span className={on ? styles.on : styles.off}>
      {on ? <Check size={14} strokeWidth={2} aria-hidden /> : <Circle size={12} strokeWidth={1.5} aria-hidden />} {children}
    </span>
  );
}

function Setup({ claude, port }: { claude: AgentsInfo["claude"]; port: number }) {
  return (
    <section className={styles.section} aria-label="Claude Code">
      <h2 className={styles.heading}>Claude Code</h2>
      <dl className={styles.facts}>
        <dt>Plugin</dt>
        <dd>
          <Status on={claude.plugin}>{claude.plugin ? "Installed: slash commands, hooks and the MCP server" : "Not installed"}</Status>
        </dd>
        <dt>MCP server</dt>
        <dd>
          <Status on={claude.plugin || claude.mcp}>{claude.plugin ? "Through the plugin" : claude.mcp ? "Added at user scope" : "Not added"}</Status>
        </dd>
      </dl>
      {!claude.plugin && (
        <>
          <p className="caption">
            The plugin brings the slash commands below, the item on your branch at session start, and the MCP server. In Claude Code, run:
          </p>
          <CodeLine text={"/plugin marketplace add amenophis1er/slate\n/plugin install slate@slate"} label="plugin install" />
          {claude.mcp && (
            <p className="caption">
              Then remove the server you added by hand, so the tools are not listed twice: <code className="mono">claude mcp remove slate</code>
            </p>
          )}
        </>
      )}
      {claude.plugin && claude.mcp && (
        <p className="caption">
          slate is also added by hand, so Claude Code lists its tools twice. Remove that one: <code className="mono">claude mcp remove slate</code>
        </p>
      )}
      {!claude.plugin && !claude.mcp && (
        <>
          <p className="caption">Or add only the MCP server, without the slash commands:</p>
          <CodeLine text={connectCommand(port)} label="command" />
        </>
      )}
      <ConnectAgent others />
    </section>
  );
}

/** What an agent can do with slate, and how to connect one. */
export function AgentsHelp() {
  const info = useQuery({ queryKey: keys.agents, queryFn: api.agents, staleTime: 30_000 });
  const health = useQuery({ queryKey: keys.health, queryFn: api.health, staleTime: 60_000 });
  const [filter, setFilter] = useState("");
  const port = serverPort(window.location, health.data);
  const prefix = info.data?.claude.plugin ? "/mcp__plugin_slate_slate__" : "/mcp__slate__";

  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const tools = (info.data?.tools ?? []).filter((t) => !q || t.name.includes(q.replace(/\s+/g, "_")) || t.description.toLowerCase().includes(q));
    const taken = new Set<string>();
    return GROUPS.map((g) => {
      const list = tools.filter((t) => !taken.has(t.name) && g.test.test(t.name));
      for (const t of list) taken.add(t.name);
      return { label: g.label, tools: list.sort((a, b) => a.name.localeCompare(b.name)) };
    }).filter((g) => g.tools.length > 0);
  }, [info.data, filter]);

  if (info.error) return <p className={styles.error}>The server did not say what it offers agents.</p>;
  if (!info.data) return null;
  const { claude, prompts, tools } = info.data;

  return (
    <>
      <Setup claude={claude} port={port} />

      <section className={styles.section} aria-label="Slash commands">
        <h2 className={styles.heading}>Slash commands</h2>
        <p className="caption">Type these in Claude Code.{claude.plugin ? "" : " The slate: ones come with the plugin."}</p>
        <dl className={styles.commands}>
          {SKILLS.map((s) => (
            <div key={s.command} className={styles.command}>
              <dt className="mono">
                {s.command} <span className={styles.dim}>{s.args}</span>
              </dt>
              <dd>{s.what}</dd>
            </div>
          ))}
          {prompts.map((p) => (
            <div key={p.name} className={styles.command}>
              <dt className="mono">
                {prefix}
                {p.name} <span className={styles.dim}>{p.args.join(" ")}</span>
              </dt>
              <dd>
                {p.title}: {p.description}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={styles.section} aria-label="MCP tools">
        <div className={styles.sectionHead}>
          <h2 className={styles.heading}>MCP tools</h2>
          <span className={styles.dim}>{tools.length}</span>
          <input className={`input ${styles.filter}`} type="search" placeholder="Filter tools" aria-label="Filter tools" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <p className="caption">Agents call these for you: ask in your own words, as in “add a card for the login bug” or “what should I pick up next?”.</p>
        {groups.length === 0 && <p className="caption">No tool matches.</p>}
        {groups.map((g) => (
          <div key={g.label} className={styles.toolGroup}>
            <h3 className={styles.subheading}>{g.label}</h3>
            <dl className={styles.commands}>
              {g.tools.map((t) => (
                <div key={t.name} className={styles.command} title={t.description}>
                  <dt className="mono">
                    {t.name}
                    {t.readOnly && <span className={styles.badge}>reads</span>}
                    {t.destructive && <span className={`${styles.badge} ${styles.danger}`}>deletes</span>}
                  </dt>
                  <dd>{lead(t.description)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </section>
    </>
  );
}
