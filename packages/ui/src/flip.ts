import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

const localMoves = new Set<string>();

/** A move this client made: it is already where the user dropped it and must not animate. */
export function markLocalMove(id: string): void {
  localMoves.add(id);
  setTimeout(() => localMoves.delete(id), 2000);
}

interface Spot {
  x: number;
  y: number;
  column: string;
}

export const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * FLIP: after every render, cards ([data-card-id] inside [data-column]) that moved since the
 * previous render, to another column or within their own, animate from their old position to the new one.
 * A card this client just dropped is already in place and does not animate; its neighbours do.
 */
export function useFlip(container: RefObject<HTMLElement | null>, version: unknown): void {
  const previous = useRef(new Map<string, Spot>());
  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const origin = root.getBoundingClientRect();
    const next = new Map<string, Spot>();
    for (const el of root.querySelectorAll<HTMLElement>("[data-card-id]")) {
      const rect = el.getBoundingClientRect();
      const spot = { x: rect.left - origin.left, y: rect.top - origin.top, column: el.closest<HTMLElement>("[data-column]")?.dataset.column ?? "" };
      const id = el.dataset.cardId!;
      next.set(id, spot);
      const before = previous.current.get(id);
      if (!before || localMoves.has(id) || reducedMotion.matches) continue;
      const dx = before.x - spot.x;
      const dy = before.y - spot.y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], {
        duration: 200,
        easing: "ease-out",
      });
    }
    previous.current = next;
  }, [container, version]);
}

/**
 * Keeps the last non-null value around for `ms` after it turns null, so a panel can play its exit.
 * Returns the value to render and whether it is leaving. Under reduced motion it leaves at once.
 */
export function useExit<T>(value: T | null, ms: number): [T | null, boolean] {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (value !== null) return setShown(value);
    if (shown === null) return;
    if (reducedMotion.matches) return setShown(null);
    const t = setTimeout(() => setShown(null), ms);
    return () => clearTimeout(t);
  }, [value, shown, ms]);
  return [value ?? shown, value === null && shown !== null];
}
