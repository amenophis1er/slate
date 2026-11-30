import { Copy, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Components } from "react-markdown";
import type { Memory } from "../api";
import { useMemories } from "../queries";
import { stamp } from "../time";
import { Markdown } from "./Markdown";
import styles from "./Notes.module.css";

const KIND: Record<Memory["stale"][number]["kind"], string> = { path: "path", identifier: "name", flag: "flag" };
/** Claude Code's memory types, in the order its instructions give them; others follow by name. */
const TYPES = ["user", "feedback", "project", "reference"];
const label = (type: string) => type.charAt(0).toUpperCase() + type.slice(1);

interface Props {
  projectId: string;
  /** The open memory's file name (the URL's `memory`), and how to change it. */
  open: string | null;
  onOpen: (file: string | null) => void;
}

/**
 * The project's notes. For now Claude Code's memories of it, read where Claude Code keeps them (read-only): a list to
 * filter by type, by what has gone stale, or by text; a memory opens in a sheet on the right.
 */
export function Notes({ projectId, open, onOpen }: Props) {
  const memories = useMemories(projectId);
  const data = memories.data;
  const [type, setType] = useState<string | null>(null);
  const [staleOnly, setStaleOnly] = useState(false);
  const [query, setQuery] = useState("");

  const all = data?.memories ?? [];
  const types = useMemo(() => {
    const present = [...new Set(all.map((m) => m.type).filter((t): t is string => !!t))];
    return present.sort((a, b) => (TYPES.indexOf(a) + 1 || 99) - (TYPES.indexOf(b) + 1 || 99) || a.localeCompare(b));
  }, [all]);
  const staleCount = all.filter((m) => m.stale.length > 0).length;
  const q = query.trim().toLowerCase();
  const shown = all.filter(
    (m) =>
      (!type || m.type === type) &&
      (!staleOnly || m.stale.length > 0) &&
      (!q || `${m.name}\n${m.description ?? ""}\n${m.body ?? ""}`.toLowerCase().includes(q)),
  );
  const current = open ? (all.find((m) => m.file === open) ?? null) : null;

  if (!data) return null;
  return (
    <div className={styles.notes} data-open={current ? "" : undefined}>
      <header className={styles.header}>
        <h2>Claude&apos;s memory</h2>
        <p className="caption">
          What Claude Code remembers about this project. Read-only: Claude Code keeps these files. Each memory&apos;s paths
          {data.checked.identifiers ? ", names and flags are" : " are"} checked against the code.
        </p>
      </header>

      <div className={styles.toolbar}>
        {types.length > 1 && (
          <div className={styles.segmented} role="radiogroup" aria-label="Type">
            {[null, ...types].map((t) => (
              <button key={t ?? "all"} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)}>
                {t ? label(t) : "All"}
              </button>
            ))}
          </div>
        )}
        {staleCount > 0 && (
          <button type="button" className={styles.toggle} aria-pressed={staleOnly} onClick={() => setStaleOnly(!staleOnly)}>
            Stale <span className={styles.count}>{staleCount}</span>
          </button>
        )}
        <input className={`input ${styles.search}`} type="search" placeholder="Filter" aria-label="Filter memories" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      {all.length === 0 ? (
        <p className={styles.empty}>No memories yet.</p>
      ) : shown.length === 0 ? (
        <p className={styles.empty}>No memory matches.</p>
      ) : (
        <ul className={styles.list} aria-label="Memories">
          {shown.map((m) => (
            <li key={m.file}>
              <button type="button" className={styles.row} aria-current={m.file === open || undefined} onClick={() => onOpen(m.file === open ? null : m.file)}>
                <span className={styles.name}>{m.name}</span>
                <span className={styles.meta}>
                  {m.stale.length > 0 && <span className={styles.gone}>{m.stale.length} gone</span>}
                  {m.type && <span>{label(m.type)}</span>}
                  <span>{stamp(m.mtime, true)}</span>
                </span>
                {m.description && <span className={styles.description}>{m.description}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}

      {current && <MemorySheet memory={current} dir={data.dir} all={all} onOpen={onOpen} onClose={() => onOpen(null)} />}
    </div>
  );
}

/** `[[name]]` in a memory names another one (Claude Code's convention); `#memory:` links stand for them in the markdown. */
const LINK = "#memory:";
/** The current URL with another memory open, for a link opened in a new tab. */
function hrefFor(file: string): string {
  const params = new URLSearchParams(location.search);
  params.set("memory", file);
  return `${location.pathname}?${params}`;
}
function withLinks(body: string): string {
  return body.replace(/\[\[([^\]\n]+)\]\]/g, (_, name: string) => `[${name}](${LINK}${encodeURIComponent(name.trim())})`);
}

function MemorySheet({ memory: m, dir, all, onOpen, onClose }: { memory: Memory; dir: string; all: Memory[]; onOpen: (file: string) => void; onClose: () => void }) {
  const components = useMemo<Components>(
    () => ({
      a: ({ node: _, href, children, ...props }) => {
        if (!href?.startsWith(LINK)) return <a {...props} href={href} target="_blank" rel="noreferrer">{children}</a>;
        const name = decodeURIComponent(href.slice(LINK.length));
        const target = all.find((x) => x.name === name || x.file === `${name}.md`);
        // A memory that is not written yet (Claude Code links them ahead of time) stays plain text.
        if (!target) return <span className={styles.missing}>{children}</span>;
        return (
          <a
            href={hrefFor(target.file)}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              onOpen(target.file);
            }}
          >
            {children}
          </a>
        );
      },
    }),
    [all, onOpen],
  );
  const [copied, setCopied] = useState(false);
  const file = `${dir}/${m.file}`;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => setCopied(false), [m.file]);
  const copy = () => void navigator.clipboard?.writeText(file).then(() => setCopied(true), () => {});

  return (
    <aside className={styles.sheet} aria-label="Memory">
      <div className={styles.sheetBody}>
        <div className={styles.sheetTop}>
          <h3>{m.name}</h3>
          <button type="button" className="btn btn-ghost" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
        <p className={styles.sheetMeta}>
          {[m.type && label(m.type), `updated ${stamp(m.mtime, true)}`].filter(Boolean).join(" · ")}
        </p>
        {m.description && <p className={styles.lead}>{m.description}</p>}
        {m.stale.length > 0 && (
          <section className={styles.staleBox} aria-label="No longer in the code">
            <h4>No longer in the code</h4>
            <ul>
              {m.stale.map((s) => (
                <li key={s.text}>
                  <code>{s.text}</code> <span className={styles.kind}>{KIND[s.kind]}</span>
                </li>
              ))}
            </ul>
            <p className="caption">Ask Claude to update or forget this memory if it no longer holds.</p>
          </section>
        )}
        {m.body === null ? <p className={styles.empty}>Too large to show here.</p> : <Markdown source={withLinks(m.body)} components={components} className={styles.memoryBody} breaks />}
      </div>
      <footer className={styles.sheetFooter}>
        <span className={`mono-sm ${styles.path}`} title={file}>
          {m.file}
        </span>
        <button type="button" className={`btn ${styles.copy}`} onClick={copy} title={file}>
          <Copy size={14} strokeWidth={1.5} /> {copied ? "Copied" : "Copy path"}
        </button>
      </footer>
    </aside>
  );
}
