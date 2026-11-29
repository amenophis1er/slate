import { useState } from "react";
import type { Memory } from "../api";
import { useMemories } from "../queries";
import { stamp } from "../time";
import { Markdown } from "./Markdown";
import styles from "./Notes.module.css";

const KIND: Record<Memory["stale"][number]["kind"], string> = { path: "path", identifier: "name", flag: "flag" };

/**
 * The project's notes. For now Claude Code's memories of it, read where Claude Code keeps them (read-only): each with its
 * type and description, the body on demand, and what it names that the code no longer has.
 */
export function Notes({ projectId }: { projectId: string }) {
  const memories = useMemories(projectId);
  const data = memories.data;
  if (!data) return null;
  const stale = data.memories.filter((m) => m.stale.length > 0).length;
  const ordered = [...data.memories].sort((a, b) => Number(b.stale.length > 0) - Number(a.stale.length > 0));
  return (
    <div className={styles.notes}>
      <section className={styles.section} aria-labelledby="memory-heading">
        <h2 id="memory-heading">Claude&apos;s memory</h2>
        <p className="caption">
          What Claude Code remembers about this project, from <span className="mono-sm">{data.dir}</span>. Read-only here: Claude keeps these
          files. {data.checked.identifiers ? "Paths, names and flags" : "Paths"} each memory mentions are checked against the code
          {data.checked.identifiers ? "" : " (names and flags too, once the project has architecture views)"}.
        </p>
        {data.memories.length === 0 ? (
          <p className={styles.empty}>No memories yet.</p>
        ) : (
          <>
            {stale > 0 && (
              <p className={styles.summary} role="status">
                {stale === 1 ? "1 memory mentions" : `${stale} memories mention`} code that is no longer there.
              </p>
            )}
            <ul className={styles.list}>
              {ordered.map((m) => (
                <MemoryCard key={m.file} memory={m} />
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

function MemoryCard({ memory: m }: { memory: Memory }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={styles.card} data-stale={m.stale.length > 0 || undefined}>
      <div className={styles.head}>
        <span className={styles.name}>{m.name}</span>
        {m.type && <span className={styles.type}>{m.type}</span>}
        <span className={styles.when}>{stamp(m.mtime, true)}</span>
      </div>
      {m.description && <p className={styles.description}>{m.description}</p>}
      {m.stale.length > 0 && (
        <p className={styles.stale}>
          No longer in the code:{" "}
          {m.stale.map((s, i) => (
            <span key={s.text}>
              {i > 0 && ", "}
              <code>{s.text}</code> <span className={styles.kind}>({KIND[s.kind]})</span>
            </span>
          ))}
        </p>
      )}
      {m.body !== null && (
        <button type="button" className="btn-link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide" : "Show"} the memory
        </button>
      )}
      {open && m.body !== null && <Markdown source={m.body} className={styles.body} />}
      <span className={`mono-sm ${styles.file}`}>{m.file}</span>
    </li>
  );
}
