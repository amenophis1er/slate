import { Maximize2, PanelRight, SquareStack } from "lucide-react";
import { type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { ITEM_LAYOUTS, type ItemLayout } from "../itemLayout";
import styles from "./ItemLayoutPicker.module.css";
import { useDismiss } from "./Popover";

const NAMES: Record<ItemLayout, string> = { sidebar: "Sidebar", modal: "Modal", full: "Full screen" };
const ICONS = { sidebar: PanelRight, modal: SquareStack, full: Maximize2 } as const;

/** The item's layout button: a small picture of each layout to pick from, the current one marked.
 *  A mouse opens it by hovering; a tap or the keyboard opens it with a click. */
export function ItemLayoutPicker({ layout, onLayout }: { layout: ItemLayout; onLayout: (layout: ItemLayout) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(box, open, close);
  const leaving = useRef<number | undefined>(undefined);
  const stay = () => window.clearTimeout(leaving.current);
  useEffect(() => stay, []);
  const enter = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    stay();
    setOpen(true);
  };
  const leave = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    stay();
    leaving.current = window.setTimeout(close, 180);
  };
  const Icon = ICONS[layout];
  return (
    <div ref={box} className={styles.wrap} onPointerEnter={enter} onPointerLeave={leave}>
      <button
        type="button"
        className="btn btn-ghost"
        aria-label="Switch layout"
        title={`Switch layout (now ${NAMES[layout]})`}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={(e) => {
          // A mouse has it open already from hovering; a click keeps it so.
          const mouse = (e.nativeEvent as globalThis.PointerEvent).pointerType === "mouse";
          setOpen((o) => mouse || !o);
        }}
      >
        <Icon size={16} strokeWidth={1.5} />
      </button>
      {open && (
        <div className={styles.panel} role="radiogroup" aria-label="Layout">
          {ITEM_LAYOUTS.map((l) => (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={l === layout}
              className={styles.option}
              onClick={() => {
                onLayout(l);
                close();
              }}
            >
              <span className={styles.picture} data-layout={l} aria-hidden="true">
                <span className={styles.page} />
                <span className={styles.sheet} />
              </span>
              {NAMES[l]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
