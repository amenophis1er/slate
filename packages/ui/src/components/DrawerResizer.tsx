import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { DRAWER_MIN, drawerMax } from "../itemLayout";
import styles from "./Drawer.module.css";

/** The sidebar's left edge: drag it to widen or narrow the item, arrow keys nudge it, a double click resets it. */
export function DrawerResizer({ width, onWidth }: { width: number | null; onWidth: (width: number | null) => void }) {
  const drag = useRef<{ x: number; w: number } | null>(null);
  const current = (el: HTMLElement) => el.parentElement?.getBoundingClientRect().width ?? DRAWER_MIN;

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: current(e.currentTarget) };
    document.body.dataset.resizing = "";
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) onWidth(drag.current.w + drag.current.x - e.clientX);
  };
  const up = () => {
    drag.current = null;
    delete document.body.dataset.resizing;
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    const by = e.key === "ArrowLeft" ? step : e.key === "ArrowRight" ? -step : 0;
    if (!by) return;
    e.preventDefault();
    onWidth(current(e.currentTarget) + by);
  };

  return (
    <div
      className={styles.resizer}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize item"
      title="Drag to resize · double-click to reset"
      tabIndex={0}
      aria-valuemin={DRAWER_MIN}
      aria-valuemax={drawerMax()}
      aria-valuenow={width ?? undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={() => onWidth(null)}
      onKeyDown={key}
    />
  );
}
