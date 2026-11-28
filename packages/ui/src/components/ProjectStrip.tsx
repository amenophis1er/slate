import type { Board } from "../api";
import { summarize } from "../overview";
import styles from "./ProjectStrip.module.css";
import { Ribbon } from "./Ribbon";

interface Props {
  board: Board;
  onMilestone: (name: string | null) => void;
}

/** The project's progress and milestone ribbon, pinned above the board and roadmap. */
export function ProjectStrip({ board, onMilestone }: Props) {
  const s = summarize(board);
  return (
    <div className={styles.strip}>
      <p className={styles.summary}>
        <strong>{board.project.name}</strong>
        <span>
          {s.counts.done} of {s.total} done
        </span>
      </p>
      {s.milestones.length > 0 && (
        <div className={styles.ribbon}>
          <Ribbon milestones={s.milestones} current={s.current} onSelect={onMilestone} compact />
        </div>
      )}
    </div>
  );
}
