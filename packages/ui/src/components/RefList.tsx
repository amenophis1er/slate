import { ArrowUpRight, FileText, GitCommitHorizontal, GitPullRequest, Layers, Link2, Plus, X } from "lucide-react";
import { useState } from "react";
import { ApiError, type PrStatus, type Ref, type RefType } from "../api";
import { fileTarget, rangeLabel } from "../refs";
import { useUnsaved } from "../settled";
import { Button } from "../vendor/strata";
import { CommitLine } from "./CommitList";
import { PR_STATES, PrState } from "./PullRequests";
import styles from "./RefList.module.css";

const ICONS = { file: FileText, url: Link2, commit: GitCommitHorizontal, pr: GitPullRequest, artifact: Layers };
const TYPES: RefType[] = ["file", "url", "commit", "pr", "artifact"];
const NAMES: Record<RefType, string> = { file: "File", url: "URL", commit: "Commit", pr: "Pull request", artifact: "Artifact" };
const PLACEHOLDER: Record<RefType, string> = {
  file: "docs/plan.md or src/a.ts#L40-80",
  url: "https://…",
  commit: "sha",
  pr: "123 or URL",
  artifact: "SLT-A3, or A3 in this project",
};

type NewRef = { type: RefType; target: string; label: string | null };

interface Props {
  refs: Ref[];
  /** The item's project: commit refs found in another repository of the workspace name it. */
  projectId: string;
  /** The project has no repository: there is no file to point at. */
  noFiles?: boolean;
  /** The status of the pr refs that have one, by ref id. */
  prs: Record<string, PrStatus> | undefined;
  onOpenFile: (ref: Ref) => void;
  onAdd: (ref: NewRef) => Promise<unknown>;
  onRemove: (ref: Ref) => void;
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
      <code className={styles.target}>{path}</code>
      {lines && <small className={styles.range}>{rangeLabel(lines)}</small>}
    </>
  );
}

/** The form that adds a ref: its type, its target and an optional label. Esc closes it. */
export function RefForm({ types = TYPES, onAdd, onDone }: { types?: RefType[]; onAdd: (ref: NewRef) => Promise<unknown>; onDone: () => void }) {
  const [type, setType] = useState<RefType>(types[0]!);
  const [target, setTarget] = useState("");
  const [label, setLabel] = useState("");
  useUnsaved(target.trim() !== "" || label.trim() !== "");
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!target.trim()) return;
    try {
      await onAdd({ type, target: target.trim(), label: label.trim() || null });
      setError(null);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  };
  return (
    <form
      className={`st-ref-form ${styles.form}`}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onDone();
        }
      }}
    >
      {types.length > 1 && (
        <select aria-label="Ref type" value={type} onChange={(e) => setType(e.target.value as RefType)}>
          {types.map((t) => (
            <option key={t} value={t}>
              {NAMES[t]}
            </option>
          ))}
        </select>
      )}
      <input autoFocus className={styles.targetInput} aria-label="Target" placeholder={PLACEHOLDER[type]} value={target} onChange={(e) => setTarget(e.target.value)} />
      <input className={styles.labelInput} aria-label="Label" placeholder="Label" value={label} onChange={(e) => setLabel(e.target.value)} />
      <Button type="submit" tone="primary" disabled={!target.trim()}>
        Add
      </Button>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** References: files open in the viewer, links in a new tab, commits copy their sha. */
export function RefList({ refs, projectId, noFiles = false, prs, onOpenFile, onAdd, onRemove }: Props) {
  const [adding, setAdding] = useState(false);

  const open = (ref: Ref) => {
    if (ref.type === "file") return onOpenFile(ref);
    const url = externalUrl(ref);
    if (url) window.open(url, "_blank", "noopener");
    else void navigator.clipboard?.writeText(ref.target);
  };

  return (
    <div className={styles.block} aria-label="References" role="region">
      <div className="st-item-heading">
        <h3>References</h3>
        <button type="button" className="st-light-btn" aria-expanded={adding} onClick={() => setAdding((a) => !a)}>
          <Plus aria-hidden="true" />
          Reference
        </button>
      </div>
      {adding && <RefForm types={noFiles ? TYPES.filter((t) => t !== "file") : TYPES} onAdd={onAdd} onDone={() => setAdding(false)} />}
      {refs.map((ref) => {
        const pr = prs?.[ref.id];
        const Icon = pr ? PR_STATES[pr.state].Icon : ICONS[ref.type];
        const external = externalUrl(ref);
        return (
          <div key={ref.id} className="st-link-line">
            <button type="button" className={styles.ref} onClick={() => open(ref)} title={refTitle(ref)}>
              <Icon aria-hidden="true" />
              {ref.type === "commit" && ref.commit !== undefined ? (
                <CommitLine sha={ref.target} commit={ref.commit} projectId={projectId} label={ref.label} />
              ) : (
                <>
                  <RefTarget value={ref} />
                  {ref.label && <small className={styles.refLabel}>{ref.label}</small>}
                  {pr && <PrState pr={pr} />}
                  {external && <ArrowUpRight aria-hidden="true" className={styles.out} />}
                </>
              )}
            </button>
            <button type="button" aria-label={`Remove ref ${ref.target}`} title="Remove" onClick={() => onRemove(ref)}>
              <X aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
