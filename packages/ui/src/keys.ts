import { useEffect, useRef } from "react";

/** Where a key belongs to what has the focus: a field, or a region with shortcuts of its own (`data-keys-own`, the canvas). */
export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.closest("[data-keys-own]") !== null;
}

/**
 * Single-key shortcuts on the window, ignored while typing in a field or holding a modifier.
 * The handler returns false when it did not use the key.
 */
export function useKeys(handler: (e: KeyboardEvent) => boolean | void, enabled = true): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isEditable(e.target)) return;
      if (ref.current(e) !== false) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}
