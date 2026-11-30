import { ArrowLeft, Check, Copy, FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type Artifact, type ArtifactSummary, api } from "../api";
import { since } from "../home";
import { useArtifact, useItemArtifacts } from "../queries";
import styles from "./Artifacts.module.css";
import { ConfirmDelete } from "./ConfirmDelete";
import { Markdown } from "./Markdown";

const KIND: Record<ArtifactSummary["kind"], string> = { markdown: "Markdown" };
const by = (a: Pick<ArtifactSummary, "author">) => (a.author === "user" ? "you" : "an agent");

interface Props {
  /** The project's artifacts, most recently changed first. */
  artifacts: ArtifactSummary[];
  /** The open artifact's id (the URL's `artifact`), and how to change it. */
  open: string | null;
  onOpen: (id: string | null) => void;
  /** Opens an item's panel. */
  onItem: (id: string) => void;
}

/**
 * The project's artifacts: documents agents (and the user) make in it. The list, or the open one on a page of its own,
 * which follows every write as it lands.
 */
export function Artifacts({ artifacts, open, onOpen, onItem }: Props) {
  const current = open ? artifacts.find((a) => a.id === open) : undefined;
  if (current) return <ArtifactPage summary={current} onBack={() => onOpen(null)} onItem={onItem} />;
  return (
    <div className={styles.index}>
      <header className={styles.header}>
        <h2>Artifacts</h2>
        <p className="caption">Documents made in this project, by agents and by you. An open one updates as it is written.</p>
      </header>
      <ul className={styles.list} aria-label="Artifacts">
        {artifacts.map((a) => (
          <li key={a.id}>
            <button type="button" className={styles.row} data-artifact-id={a.id} onClick={() => onOpen(a.id)}>
              <span className={styles.name}>{a.title}</span>
              <span className={styles.meta}>
                <span>{KIND[a.kind]}</span>
                <span title={new Date(a.updatedAt).toLocaleString()}>{since(a.updatedAt)}</span>
              </span>
              <span className={styles.sub}>
                {a.item ? (
                  <>
                    {a.item.key && <span className="mono-sm">{a.item.key}</span>} {a.item.title}
                  </>
                ) : (
                  "Not on an item"
                )}
              </span>
              <span className={styles.meta}>
                Revision {a.revision}, by {by(a)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The markdown without a first heading that only repeats the title, which the page already shows. */
function body(a: Artifact): string {
  const first = /^\s*#\s+(.+?)\s*#*\s*(?:\r?\n|$)/.exec(a.content);
  return first && first[1]!.toLowerCase() === a.title.trim().toLowerCase() ? a.content.slice(first[0].length) : a.content;
}

/** Whether the artifact was rewritten while on show: true for a moment after each new revision. */
function useJustUpdated(artifact: Artifact | undefined): boolean {
  const seen = useRef<{ id: string; revision: number } | null>(null);
  const [fresh, setFresh] = useState(false);
  const id = artifact?.id;
  const revision = artifact?.revision;
  useEffect(() => {
    if (id === undefined || revision === undefined) return;
    const before = seen.current;
    seen.current = { id, revision };
    if (before?.id !== id || revision <= before.revision) {
      setFresh(false);
      return;
    }
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), 2500);
    return () => clearTimeout(timer);
  }, [id, revision]);
  return fresh;
}

function ArtifactPage({ summary, onBack, onItem }: { summary: ArtifactSummary; onBack: () => void; onItem: (id: string) => void }) {
  const artifact = useArtifact(summary.id).data;
  const fresh = useJustUpdated(artifact);
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [artifact?.revision]);
  // The list's row is there before the content is, and after a write it is the newer of the two.
  const shown = artifact && artifact.revision >= summary.revision ? artifact : summary;
  const copy = () => artifact && void navigator.clipboard?.writeText(artifact.content).then(() => setCopied(true), () => {});

  return (
    <article className={styles.page} aria-label={shown.title}>
      <div className={styles.bar}>
        <button type="button" className={`btn btn-link ${styles.back}`} onClick={onBack}>
          <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" /> Artifacts
        </button>
        <span className={styles.grow} />
        <button type="button" className={`btn ${styles.action}`} onClick={copy} disabled={!artifact}>
          {copied ? <Check size={14} strokeWidth={1.5} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.5} aria-hidden="true" />} {copied ? "Copied" : "Copy markdown"}
        </button>
        <ConfirmDelete label="Delete" onConfirm={() => void api.deleteArtifact(summary.id).then(onBack, () => {})} />
      </div>
      <header className={styles.head}>
        <h1>{shown.title}</h1>
        <p className={styles.facts}>
          <span>{KIND[shown.kind]}</span>
          <span className={styles.revision} data-fresh={fresh || undefined} aria-live="polite">
            {fresh ? `Updated to revision ${shown.revision}` : `Revision ${shown.revision}`}
          </span>
          <span title={new Date(shown.updatedAt).toLocaleString()}>
            by {by(shown)}, {since(shown.updatedAt)}
          </span>
          {shown.item && (
            <button type="button" className={styles.item} onClick={() => onItem(shown.item!.id)} title="Open the item">
              {shown.item.key && <span className="mono-sm">{shown.item.key}</span>} {shown.item.title}
            </button>
          )}
        </p>
      </header>
      <div className={styles.paper}>{artifact ? <Markdown source={body(artifact)} className={styles.doc} /> : null}</div>
    </article>
  );
}

/** The item panel's Artifacts field: the artifacts attached to the item; nothing when there are none. */
export function ArtifactList({ projectId, itemId, onOpen }: { projectId: string; itemId: string; onOpen: (id: string) => void }) {
  const artifacts = useItemArtifacts(projectId, itemId).data;
  if (!artifacts || artifacts.length === 0) return null;
  return (
    <section className={styles.field} aria-label="Artifacts">
      <div className="label">Artifacts</div>
      <ul className={styles.fieldList}>
        {artifacts.map((a) => (
          <li key={a.id}>
            <button type="button" className={styles.fieldRow} onClick={() => onOpen(a.id)} title={`Revision ${a.revision}, by ${by(a)}`}>
              <FileText size={14} strokeWidth={1.5} className={styles.icon} aria-hidden="true" />
              <span className={styles.fieldName}>{a.title}</span>
              <span className={styles.fieldMeta}>{since(a.updatedAt)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
