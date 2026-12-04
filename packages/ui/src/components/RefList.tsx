import { ExternalLink, FileText, GitCommitHorizontal, GitPullRequest, Paperclip, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, type Ref, type RefType } from "../api";
import { fileTarget, rangeLabel } from "../refs";
import { CommitLine } from "./CommitList";
import styles from "./RefList.module.css";

const ICONS = { file: FileText, url: ExternalLink, commit: GitCommitHorizontal, pr: GitPullRequest, artifact: Paperclip };
const TYPES: RefType[] = ["file", "url", "commit", "pr", "artifact"];
const PLACEHOLDER: Record<RefType, string> = {
  file: "docs/plan.md or src/a.ts#L40-80",
  url: "https://…",
  commit: "sha",
  pr: "123 or URL",
  artifact: "SLT-A3, or A3 in this project",
};

interface Props {
  refs: Ref[];
  /** The item's project: commit refs found in another repository of the workspace name it. */
  projectId: string;
  onOpenFile: (ref: Ref) => void;
  onAdd: (ref: { type: RefType; target: string; label: string | null }) => Promise<unknown>;
  onRemove: (ref: Ref) => void;
  /** Bumped to open the add form; with no refs the section shows only while adding. */
  request: number;
  /** The type the form opens with when `request` is bumped. */
  requestType?: RefType;
}

function externalUrl(ref: Ref): string | null {
  if (ref.type === "url" || (ref.type === "pr" && /^https?:/.test(ref.target))) return ref.target;
  return null;
}

function refTitle(ref: Ref): string {
  if (ref.type === "file") return fileTarget(ref.target).lines ? `View ${ref.target}` : "View file";
  if (ref.type !== "commit") return "Open link";
  if (ref.commit) return `${ref.commit.author} · ${ref.commit.sha}\n${ref.commit.projectPath}\nClick to copy the sha`;
  return ref.commit === null ? `${ref.target} is in no repository of this workspace\nClick to copy the sha` : "Copy sha";
}

/** A ref's target; a file ref's line range shows apart from its path (`src/a.ts` `L40–80`). */
function RefTarget({ value }: { value: Ref }) {
  const { path, lines } = value.type === "file" ? fileTarget(value.target) : { path: value.target, lines: null };
  return (
    <>
      <span className={`mono ${styles.target}`}>{path}</span>
      {lines && <span className={`mono-sm ${styles.range}`}>{rangeLabel(lines)}</span>}
    </>
  );
}

export function RefList({ refs, projectId, onOpenFile, onAdd, onRemove, request, requestType = "file" }: Props) {
  const [adding, setAdding] = useState(false);
  const [type, setType] = useState<RefType>("file");
  const [target, setTarget] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (request > 0) {
      setAdding(true);
      setType(requestType);
    }
    // Only a new request opens the form.
  }, [request]);

  const submit = async () => {
    if (!target.trim()) return;
    try {
      await onAdd({ type, target: target.trim(), label: label.trim() || null });
      setTarget("");
      setLabel("");
      setError(null);
      setAdding(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  };

  const open = (ref: Ref) => {
    if (ref.type === "file") return onOpenFile(ref);
    const url = externalUrl(ref);
    if (url) window.open(url, "_blank", "noopener");
    else void navigator.clipboard?.writeText(ref.target);
  };

  if (refs.length === 0 && !adding) return null;
  return (
    <section className={styles.section}>
      <div className="label">Refs</div>
      <div className={styles.list}>
        {refs.map((ref) => {
          const Icon = ICONS[ref.type];
          return (
            <div key={ref.id} className={styles.row}>
              <button
                type="button"
                className={styles.ref}
                onClick={() => open(ref)}
                title={refTitle(ref)}
              >
                <Icon size={14} strokeWidth={1.5} />
                {ref.type === "commit" && ref.commit !== undefined ? (
                  <CommitLine sha={ref.target} commit={ref.commit} projectId={projectId} label={ref.label} />
                ) : (
                  <>
                    <RefTarget value={ref} />
                    {ref.label && <span className={styles.refLabel}>{ref.label}</span>}
                  </>
                )}
              </button>
              <button type="button" className={styles.remove} aria-label={`Remove ref ${ref.target}`} onClick={() => onRemove(ref)}>
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
          );
        })}
        {adding ? (
          <form
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setAdding(false);
              }
            }}
          >
            <div className={styles.types} role="radiogroup" aria-label="Ref type">
              {TYPES.map((t) => (
                <button key={t} type="button" role="radio" aria-checked={t === type} onClick={() => setType(t)}>
                  {t}
                </button>
              ))}
            </div>
            <input
              autoFocus
              className={`input mono ${styles.targetInput}`}
              aria-label="Target"
              placeholder={PLACEHOLDER[type]}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            />
            <input className={`input ${styles.labelInput}`} aria-label="Label" placeholder="label" value={label} onChange={(e) => setLabel(e.target.value)} />
            <button type="submit" className="btn">
              Add
            </button>
            {error && <div className={styles.error}>{error}</div>}
          </form>
        ) : (
          <button type="button" className="add" onClick={() => setAdding(true)}>
            + ref
          </button>
        )}
      </div>
    </section>
  );
}
