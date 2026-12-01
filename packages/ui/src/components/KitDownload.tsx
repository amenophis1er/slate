import { Package } from "lucide-react";
import { useRef, useState } from "react";
import styles from "./MoveArtifact.module.css";
import { useDismiss } from "./Popover";

const frames = (n: number) => (n === 1 ? "1 frame" : `${n} frames`);
const WHAT = "SVG, and PNG at 1× and 2×";

/**
 * A design's frames as a zip to hand on. With some frames chosen it asks which: all of them, or the chosen ones;
 * otherwise it downloads them all at once.
 */
export function KitDownload({ href, total, chosen, className }: { href: string; total: number; chosen: number; className: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, open, () => setOpen(false));
  const url = (which: "all" | "chosen") => `${href}${href.includes("?") ? "&" : "?"}frames=${which}`;
  const label = (
    <>
      <Package size={14} strokeWidth={1.5} aria-hidden="true" /> <span>Kit</span>
    </>
  );
  if (chosen === 0 || chosen === total)
    return (
      <a className={className} href={url("all")} download title={`A zip of ${total === 1 ? "the frame" : `all ${total} frames`}: ${WHAT}`}>
        {label}
      </a>
    );
  return (
    <div ref={box} className={styles.wrap}>
      <button type="button" className={className} aria-expanded={open} title={`A zip of the frames: ${WHAT}`} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && (
        <div className={`${styles.panel} ${styles.menu}`} role="menu" aria-label="Download a kit">
          <a role="menuitem" className={styles.option} href={url("all")} download onClick={() => setOpen(false)}>
            <strong>All frames</strong>
            <span>{frames(total)}</span>
          </a>
          <a role="menuitem" className={styles.option} href={url("chosen")} download onClick={() => setOpen(false)}>
            <strong>Chosen frames</strong>
            <span>{frames(chosen)}</span>
          </a>
          <p className={styles.hint}>{WHAT}, with the board as index.html.</p>
        </div>
      )}
    </div>
  );
}
