import { useCallback, useSyncExternalStore } from "react";
import { save } from "./storage";

const media = window.matchMedia("(prefers-color-scheme: dark)");

function isDark(): boolean {
  const override = document.documentElement.dataset.theme;
  return override ? override === "dark" : media.matches;
}

const listeners = new Set<() => void>();
function subscribe(onChange: () => void) {
  listeners.add(onChange);
  media.addEventListener("change", onChange);
  return () => {
    listeners.delete(onChange);
    media.removeEventListener("change", onChange);
  };
}

/** Follows the system until toggled; the toggle stores an explicit light or dark override. */
export function useTheme(): { dark: boolean; toggle: () => void } {
  const dark = useSyncExternalStore(subscribe, isDark);
  const toggle = useCallback(() => {
    const next = isDark() ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    save("theme", next);
    for (const l of listeners) l();
  }, []);
  return { dark, toggle };
}
