import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useState } from "react";
import { ApiError } from "../api";
import { RemapDialog, type Stranded } from "./RemapDialog";
import styles from "./MilestonesEditor.module.css";

interface Props {
  milestones: string[];
  onSave: (milestones: string[], remap?: Record<string, string | null>) => Promise<unknown>;
}

/** The project's milestone order drives the roadmap. Removing one in use asks where its items go. */
export function MilestonesEditor({ milestones, onSave }: Props) {
  const [list, setList] = useState(milestones);
  const [text, setText] = useState("");
  const [stranded, setStranded] = useState<Stranded[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const changed = JSON.stringify(list) !== JSON.stringify(milestones);

  const swap = (i: number, j: number) => {
    const next = [...list];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setList(next);
  };
  const add = () => {
    const name = text.trim();
    if (name && !list.includes(name)) setList([...list, name]);
    setText("");
  };
  const save = async (remap?: Record<string, string | null>) => {
    setError(null);
    try {
      await onSave(list, remap);
      setStranded(null);
    } catch (err) {
      if (err instanceof ApiError && err.code === "milestone_in_use") {
        const data = err.data as { milestones: { name: string; count: number }[] };
        setStranded(data.milestones.map((m) => ({ key: m.name, label: m.name, count: m.count })));
      } else setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className={styles.editor}>
      {list.length === 0 && <p className="caption">No milestones. Setting one on an item adds it here.</p>}
      <ol className={styles.list}>
        {list.map((m, i) => (
          <li key={m} className={styles.row}>
            <span className={`mono ${styles.index}`}>{i + 1}</span>
            <span className={`mono ${styles.name}`}>{m}</span>
            <button type="button" className={`btn btn-ghost ${styles.icon}`} aria-label={`Move ${m} up`} disabled={i === 0} onClick={() => swap(i, i - 1)}>
              <ArrowUp size={14} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className={`btn btn-ghost ${styles.icon}`}
              aria-label={`Move ${m} down`}
              disabled={i === list.length - 1}
              onClick={() => swap(i, i + 1)}
            >
              <ArrowDown size={14} strokeWidth={1.5} />
            </button>
            <button type="button" className={`btn btn-ghost ${styles.icon}`} aria-label={`Remove ${m}`} onClick={() => setList(list.filter((x) => x !== m))}>
              <X size={14} strokeWidth={1.5} />
            </button>
          </li>
        ))}
      </ol>
      <form
        className={styles.add}
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input className="input mono" aria-label="New milestone" placeholder="New milestone" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn" disabled={!text.trim()}>
          Add
        </button>
      </form>
      {stranded && (
        <RemapDialog<string | null>
          title="Some removed milestones still have items."
          stranded={stranded}
          targets={[...list.map((m) => ({ value: m, label: m })), { value: null, label: "No milestone" }]}
          onConfirm={(remap) => void save(remap)}
          onCancel={() => setStranded(null)}
        />
      )}
      {error && <p className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        <button type="button" className="btn btn-primary" disabled={!changed} onClick={() => void save()}>
          Save milestones
        </button>
        {changed && (
          <button type="button" className="btn btn-link" onClick={() => setList(milestones)}>
            Reset
          </button>
        )}
      </div>
    </div>
  );
}
