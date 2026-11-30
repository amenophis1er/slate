import { useCallback, useSyncExternalStore } from "react";
import { TOUCH_VIEW } from "./touch";

export type View = "overview" | "board" | "roadmap" | "architecture" | "notes" | "artifacts" | "workspace" | "settings";
const VIEWS: View[] = ["overview", "board", "roadmap", "architecture", "notes", "artifacts", "workspace", "settings"];

export interface UrlState {
  view: View;
  project: string | null;
  item: string | null;
  /** The architecture view on show (`system`), only with the Architecture view. */
  arch: string | null;
  /** The touch map's milestone (see `scopeParam`), only with its view. */
  milestone: string | null;
  /** The touch map's highlighted component (`kind:id`), only with its view. */
  component: string | null;
  /** The memory open in the Notes view (its file name), only with that view. */
  memory: string | null;
  /** The artifact open in the Artifacts view (its id), only with that view. */
  artifact: string | null;
}

const CHANGE = "slate:navigate";

function read(): UrlState {
  const params = new URLSearchParams(location.search);
  const view = params.get("view") as View | null;
  return {
    view: view && VIEWS.includes(view) ? view : "overview",
    project: params.get("project"),
    item: params.get("item"),
    arch: params.get("arch"),
    milestone: params.get("milestone"),
    component: params.get("component"),
    memory: params.get("memory"),
    artifact: params.get("artifact"),
  };
}

let cached = { search: "", state: read() };
function snapshot(): UrlState {
  if (cached.search !== location.search) cached = { search: location.search, state: read() };
  return cached.state;
}

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(CHANGE, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(CHANGE, onChange);
  };
}

export function navigate(patch: Partial<UrlState>, { replace = false } = {}): void {
  const next = { ...snapshot(), ...patch };
  const params = new URLSearchParams();
  if (next.project) params.set("project", next.project);
  if (next.view !== "overview") params.set("view", next.view);
  if (next.view === "architecture" && next.arch) params.set("arch", next.arch);
  if (next.view === "architecture" && next.arch === TOUCH_VIEW) {
    if (next.milestone !== null) params.set("milestone", next.milestone);
    if (next.component) params.set("component", next.component);
  }
  if (next.view === "notes" && next.memory) params.set("memory", next.memory);
  if (next.view === "artifacts" && next.artifact) params.set("artifact", next.artifact);
  if (next.item) params.set("item", next.item);
  const search = params.size ? `?${params}` : "";
  if (search === location.search) return;
  history[replace ? "replaceState" : "pushState"](null, "", `${location.pathname}${search}`);
  window.dispatchEvent(new Event(CHANGE));
}

/** View, project and open item live in the URL so reloads and back/forward keep them. */
export function useUrlState(): [UrlState, typeof navigate] {
  const state = useSyncExternalStore(subscribe, snapshot);
  return [state, useCallback(navigate, [])];
}
