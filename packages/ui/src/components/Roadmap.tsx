import type { Board } from "../api";
import { roadmap } from "../board";
import styles from "./Roadmap.module.css";
import { RoadmapRow } from "./RoadmapRow";

interface Props {
  board: Board;
  selectedId: string | null;
  onOpen: (id: string) => void;
}

export function Roadmap({ board, selectedId, onOpen }: Props) {
  const sections = roadmap(board, board.project.milestones);
  if (sections.length === 0) return <p className="caption">No items. Press n on the board.</p>;
  return (
    <div className={styles.roadmap}>
      {sections.map((s) => (
        <section key={s.milestone ?? ""}>
          <h3 className={styles.heading}>
            <span>{s.milestone ?? "Unscheduled"}</span>
            <span className={`mono ${styles.progress}`}>
              {s.done}/{s.rows.length} done
            </span>
          </h3>
          <div className={styles.rows}>
            {s.rows.map(({ item, column }) => (
              <RoadmapRow
                key={item.id}
                item={item}
                status={column.label}
                done={column.kind === "done"}
                selected={item.id === selectedId}
                onOpen={() => onOpen(item.id)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
