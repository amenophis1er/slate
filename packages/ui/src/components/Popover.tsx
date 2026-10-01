import { type ReactNode, type RefObject, useEffect } from "react";
import styles from "./Popover.module.css";

/** Closes on a pointer down outside `ref` or on Escape. */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [ref, open, onClose]);
}

export function PopoverPanel({ children, align = "start", wide = false }: { children: ReactNode; align?: "start" | "end"; wide?: boolean }) {
  return <div className={`${styles.panel} ${align === "end" ? styles.end : ""} ${wide ? styles.wide : ""}`}>{children}</div>;
}

interface MenuItemProps {
  children: ReactNode;
  active?: boolean;
  selected?: boolean;
  onSelect: () => void;
  onHover?: () => void;
}

export function MenuItem({ children, active, selected, onSelect, onHover }: MenuItemProps) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected ?? false}
      className={`${styles.item} ${active ? styles.active : ""}`}
      onPointerMove={onHover}
      onClick={onSelect}
    >
      {children}
    </button>
  );
}
