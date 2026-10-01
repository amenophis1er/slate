/** localStorage holds only the last workspace and the theme override; it may be unavailable. */
export function load(key: "workspace" | "theme"): string | null {
  try {
    return localStorage.getItem(`slate.${key}`);
  } catch {
    return null;
  }
}

export function save(key: "workspace" | "theme", value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(`slate.${key}`);
    else localStorage.setItem(`slate.${key}`, value);
  } catch {
    // private mode or blocked storage: the choice just is not remembered
  }
}
