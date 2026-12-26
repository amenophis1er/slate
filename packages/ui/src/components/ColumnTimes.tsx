import { duration } from "@slate/core/duration";
import type { Status } from "../api";
import { useItemMoves } from "../queries";
import { columnTimes } from "../statistics";
import { stamp } from "../time";
import styles from "./ColumnTimes.module.css";

/** How long an item was in each column. Nothing for one that has not moved since slate records it. */
export function ColumnTimes({ itemId, statuses }: { itemId: string; statuses: Status[] }) {
  const moves = useItemMoves(itemId).data ?? [];
  const { times, whole } = columnTimes(moves, statuses);
  if (times.length === 0) return null;
  return (
    <section aria-label="Time in each column">
      <div className="label">Time in each column</div>
      <dl className={styles.times}>
        {times.map((t) => (
          <div key={t.key}>
            <dt>{t.label}</dt>
            <dd>
              {duration(t.ms)}
              {t.now && " so far"}
            </dd>
          </div>
        ))}
      </dl>
      {!whole && <p className={styles.note}>Recorded since {stamp(moves[0]!.at, false)}; what came before is not known.</p>}
    </section>
  );
}
