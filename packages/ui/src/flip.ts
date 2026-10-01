import { type RefObject, useLayoutEffect, useRef } from "react";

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

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * FLIP: after every render, cards ([data-card-id] inside [data-column]) that changed column
 * since the previous render animate from their old position to the new one.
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
      if (!before || before.column === spot.column || localMoves.has(id) || reducedMotion.matches) continue;
      el.animate([{ transform: `translate(${before.x - spot.x}px, ${before.y - spot.y}px)` }, { transform: "none" }], {
        duration: 200,
        easing: "ease-out",
      });
    }
    previous.current = next;
  }, [container, version]);
}
