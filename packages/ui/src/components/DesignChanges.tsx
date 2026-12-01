import { useMemo } from "react";
import { compareDesigns, readDesign, type FrameChange } from "../design";
import { FrameView } from "./DesignBoard";
import styles from "./DesignChanges.module.css";

const LABEL: Record<FrameChange["what"], string> = { added: "Added", removed: "Removed", redrawn: "Redrawn", edited: "Changed" };

/**
 * What a revision of a design changed, as a designer reads it: the board's own changes in a line each, then each
 * frame that changed, drawn before and after side by side (a new one or a removed one on its own).
 */
export function DesignChanges({ before, after, against }: { before: string; after: string; against: number | null }) {
  const { board, frames } = useMemo(() => compareDesigns(readDesign(before), readDesign(after)), [before, after]);
  if (board.length === 0 && frames.length === 0) return <p className={styles.quiet}>Nothing on the board changed{against ? ` since revision ${against}` : ""}.</p>;
  return (
    <div className={styles.changes}>
      <p className={styles.quiet}>
        {frames.length === 1 ? "1 frame" : `${frames.length} frames`} changed{against ? `, against revision ${against}` : ""}.
      </p>
      {board.length > 0 && (
        <ul className={styles.board} aria-label="Board changes">
          {board.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {frames.map((f) => (
        <section key={f.id} className={styles.frame} aria-label={`${f.name}: ${LABEL[f.what].toLowerCase()}`} data-what={f.what}>
          <header className={styles.head}>
            <span className={styles.badge} data-what={f.what}>
              {LABEL[f.what]}
            </span>
            <h3>{f.name}</h3>
            {f.after?.change && f.what === "redrawn" && <span className={styles.change}>{f.after.change}</span>}
          </header>
          {f.details.length > 0 && <p className={styles.details}>{f.details.join(" · ")}</p>}
          <div className={styles.pair} data-single={f.what !== "redrawn" || undefined}>
            {f.what === "redrawn" && f.before && (
              <figure>
                <div className={styles.thumb} style={{ aspectRatio: `${f.before.width} / ${f.before.height}` }}>
                  <FrameView frame={f.before} content={f.before.content} title={`${f.name}, before`} />
                </div>
                <figcaption>Before</figcaption>
              </figure>
            )}
            {(f.after ?? f.before) && (
              <figure data-removed={f.what === "removed" || undefined}>
                <div className={styles.thumb} style={{ aspectRatio: `${(f.after ?? f.before)!.width} / ${(f.after ?? f.before)!.height}` }}>
                  <FrameView frame={(f.after ?? f.before)!} content={(f.after ?? f.before)!.content} title={`${f.name}, ${f.what === "removed" ? "removed" : "after"}`} />
                </div>
                <figcaption>{f.what === "redrawn" ? "After" : f.what === "removed" ? "As it was" : "Now"}</figcaption>
              </figure>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
