/** localStorage holds the last workspace, the theme override, how an item opens, the version whose notice was dismissed and the items parked in the tray; it may be unavailable. */
export type StoredKey = "workspace" | "theme" | "itemLayout" | "tray" | "drawerWidth" | "boardView" | "sidebar" | "updateDismissed";

export function load(key: StoredKey): string | null {
  try {
    return localStorage.getItem(`slate.${key}`);
  } catch {
    return null;
  }
}

export function save(key: StoredKey, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(`slate.${key}`);
    else localStorage.setItem(`slate.${key}`, value);
  } catch {
    // private mode or blocked storage: the choice just is not remembered
  }
}
