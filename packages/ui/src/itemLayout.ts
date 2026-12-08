import { useCallback, useState } from "react";
import { load, save } from "./storage";

/** How an open item shows: beside the page, over it in a panel, or in its place. */
export type ItemLayout = "sidebar" | "modal" | "full";
export const ITEM_LAYOUTS: ItemLayout[] = ["sidebar", "modal", "full"];

const readLayout = (): ItemLayout => {
  const stored = load("itemLayout");
  return ITEM_LAYOUTS.includes(stored as ItemLayout) ? (stored as ItemLayout) : "sidebar";
};

/** The layout open items take, remembered in this browser. */
export function useItemLayout(): [ItemLayout, (layout: ItemLayout) => void] {
  const [layout, setLayout] = useState(readLayout);
  const choose = useCallback((next: ItemLayout) => {
    setLayout(next);
    save("itemLayout", next === "sidebar" ? null : next);
  }, []);
  return [layout, choose];
}

/** At most this many items wait in the tray; parking one more lets the oldest go. */
export const TRAY_MAX = 5;

const readTray = (): string[] => {
  try {
    const parsed: unknown = JSON.parse(load("tray") ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string").slice(-TRAY_MAX) : [];
  } catch {
    return [];
  }
};

/** Items minimised to the tray, oldest first, by id; kept across reloads. */
export function useTray(): { ids: string[]; park: (id: string) => void; remove: (id: string) => void } {
  const [ids, setIds] = useState(readTray);
  const store = (next: string[]) => {
    save("tray", next.length ? JSON.stringify(next) : null);
    return next;
  };
  const park = useCallback((id: string) => setIds((list) => store([...list.filter((x) => x !== id), id].slice(-TRAY_MAX))), []);
  const remove = useCallback((id: string) => setIds((list) => (list.includes(id) ? store(list.filter((x) => x !== id)) : list)), []);
  return { ids, park, remove };
}
