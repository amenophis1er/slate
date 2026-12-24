import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useState } from "react";
import { ApiError } from "../api";
import { useUnsaved } from "../settled";
import { Button, IconButton } from "../vendor/strata";
import styles from "./MilestonesEditor.module.css";
import { RemapDialog, type Stranded } from "./RemapDialog";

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
  useUnsaved(changed || text.trim() !== "");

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
      {list.length === 0 && <p>No milestones. Setting one on an item adds it here.</p>}
      <ol className={styles.list}>
        {list.map((m, i) => (
          <li key={m} className={`st-pref-line ${styles.row}`}>
            <code className={styles.index}>{i + 1}</code>
            <span className={styles.name}>{m}</span>
            <IconButton label={`Move ${m} up`} disabled={i === 0} onClick={() => swap(i, i - 1)}>
              <ArrowUp aria-hidden />
            </IconButton>
            <IconButton label={`Move ${m} down`} disabled={i === list.length - 1} onClick={() => swap(i, i + 1)}>
              <ArrowDown aria-hidden />
            </IconButton>
            <IconButton label={`Remove ${m}`} onClick={() => setList(list.filter((x) => x !== m))}>
              <X aria-hidden />
            </IconButton>
          </li>
        ))}
      </ol>
      <div className={`st-pref-line ${styles.add}`}>
        <input
          aria-label="New milestone"
          placeholder="New milestone"
          value={text}
          maxLength={60}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button disabled={!text.trim()} onClick={add}>
          Add
        </Button>
      </div>
      {stranded && (
        <RemapDialog<string | null>
          title="Some removed milestones still have items."
          stranded={stranded}
          targets={[...list.map((m) => ({ value: m, label: m })), { value: null, label: "No milestone" }]}
          onConfirm={(remap) => void save(remap)}
          onCancel={() => setStranded(null)}
        />
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className="st-pref-save">
        {changed && <Button onClick={() => setList(milestones)}>Reset</Button>}
        <Button tone="primary" disabled={!changed} onClick={() => void save()}>
          Save milestones
        </Button>
      </div>
    </div>
  );
}
