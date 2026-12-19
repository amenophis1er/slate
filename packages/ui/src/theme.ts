import { useCallback, useSyncExternalStore } from "react";
import { load, save } from "./storage";

/** System follows the operating system; light and dark are stored overrides. */
export type Appearance = "system" | "light" | "dark";

const media = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

function stored(): Appearance {
  const value = load("theme");
  return value === "light" || value === "dark" ? value : "system";
}

function resolve(appearance: Appearance): "light" | "dark" {
  return appearance === "system" ? (media.matches ? "dark" : "light") : appearance;
}

/** Strata switches every role with data-strata on the root element. index.html sets it before first paint. */
function apply(): void {
  document.documentElement.dataset.strata = resolve(stored());
  for (const l of listeners) l();
}
media.addEventListener("change", apply);

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function setAppearance(next: Appearance): void {
  save("theme", next === "system" ? null : next);
  apply();
}

export function useTheme(): { appearance: Appearance; dark: boolean; set: (next: Appearance) => void; toggle: () => void } {
  const appearance = useSyncExternalStore(subscribe, stored);
  const dark = useSyncExternalStore(subscribe, () => resolve(stored()) === "dark");
  const toggle = useCallback(() => setAppearance(resolve(stored()) === "dark" ? "light" : "dark"), []);
  return { appearance, dark, set: setAppearance, toggle };
}
