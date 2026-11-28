import { Check } from "lucide-react";
import { useEffect, useRef } from "react";
import type { MilestoneSummary } from "../overview";
import { ProgressBar } from "./Progress";
import styles from "./Ribbon.module.css";

interface Props {
  milestones: MilestoneSummary[];
  current: MilestoneSummary | null;
  onSelect: (name: string | null) => void;
  /** One line per milestone (name and done/total), for the strip above the board and roadmap. */
  compact?: boolean;
}

/** Milestones left to right in the project's order, in equal segments. */
export function Ribbon({ milestones, current, onSelect, compact = false }: Props) {
  const list = useRef<HTMLOListElement>(null);
  // When the ribbon scrolls sideways, bring "You are here" into view without moving the page.
  useEffect(() => {
    const ol = list.current;
    const here = ol?.querySelector<HTMLElement>("[aria-current]")?.parentElement;
    if (ol && here && ol.scrollWidth > ol.clientWidth) ol.scrollLeft = here.offsetLeft - ol.offsetLeft - 16;
  }, [current?.name]);
  if (milestones.length === 0) return null;
  // Two or more finished milestones before the current one fold into a single segment.
  const lead = current ? milestones.indexOf(current) : -1;
  const folded = lead >= 2 && milestones.slice(0, lead).every((m) => m.total > 0 && m.open.length === 0) ? milestones.slice(0, lead) : [];
  const shown = milestones.slice(folded.length);
  return (
    <ol ref={list} className={`${styles.ribbon} ${compact ? styles.compact : ""}`} aria-label="Milestones">
      {folded.length > 0 && (
        <li className={styles.foldedItem}>
          <button
            type="button"
            className={`${styles.segment} ${styles.folded}`}
            title={`Finished: ${folded.map((m) => m.name ?? "No milestone").join(", ")}`}
            onClick={() => onSelect(folded[0]!.name)}
          >
            <span className={styles.name}>
              <Check size={compact ? 14 : 16} strokeWidth={2.5} className={styles.check} aria-hidden="true" />
              <span className={styles.text}>{folded.length} finished</span>
            </span>
            {!compact && <span className={styles.meta}>{folded.map((m) => m.name).join(", ")}</span>}
            <ProgressBar counts={{ backlog: 0, active: 0, review: 0, done: 1 }} total={1} />
          </button>
        </li>
      )}
      {shown.map((m) => {
        const here = m === current;
        const finished = m.total > 0 && m.open.length === 0;
        const name = m.name ?? "No milestone";
        return (
          <li key={m.name ?? ""}>
            <button
              type="button"
              className={styles.segment}
              aria-current={here ? "step" : undefined}
              title={compact ? `${name}: ${m.counts.done} of ${m.total} done${here ? ". You are here" : ""}` : undefined}
              onClick={() => onSelect(m.name)}
            >
              <span className={styles.name}>
                {finished && <Check size={compact ? 14 : 16} strokeWidth={2.5} className={styles.check} aria-label="Finished" />}
                <span className={styles.text}>{name}</span>
                {compact
                  ? m.total > 0 && !finished && <span className={styles.fraction}>{`${m.counts.done}/${m.total}`}</span>
                  : here && <span className={styles.here}>You are here</span>}
              </span>
              {!compact && (
                <span className={styles.meta}>
                  {m.total === 0 ? "No items" : finished ? `All ${m.total} done` : `${m.counts.done} of ${m.total} done · ${m.open.length} left`}
                </span>
              )}
              <ProgressBar counts={m.counts} total={m.total} />
            </button>
          </li>
        );
      })}
    </ol>
  );
}
