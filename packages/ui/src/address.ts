/**
 * The page's address, read and written: `/SLT/artifacts/SLT-A1?item=SLT-42`. A project is named by its key and an
 * open item by its key, while the app works with ids (events and caches are by id), so both directions go through
 * `Names`, what is known so far of which key is which id. No DOM here: `url.ts` binds it to the browser.
 *
 * The older form, everything in the query (`?project=<id>&view=board`), is still read.
 */
import { TOUCH_VIEW } from "./touch";

export type View = "overview" | "board" | "roadmap" | "architecture" | "notes" | "artifacts" | "workspace" | "settings";
export const VIEWS: View[] = ["overview", "board", "roadmap", "architecture", "notes", "artifacts", "workspace", "settings"];
/** The views that have an address without a project. */
const ROOT_VIEWS = new Set<string>(["workspace", "settings"]);
const PROJECT_KEY = /^[A-Za-z]{2,5}$/;

export interface UrlState {
  view: View;
  /** The project's id. */
  project: string | null;
  /** The open item's id; its key while the id is not known yet (a link opened cold). */
  item: string | null;
  /** The architecture view on show (`system`), only with the Architecture view. */
  arch: string | null;
  /** The touch map's milestone (see `scopeParam`), only with its view. */
  milestone: string | null;
  /** The touch map's highlighted component (`kind:id`), only with its view. */
  component: string | null;
  /** The memory open in the Notes view (its file name), only with that view. */
  memory: string | null;
  /** The artifact open in the Artifacts view (its key, or its id), only with that view. */
  artifact: string | null;
  /** A design's frame open on its own (its id), only with an open artifact. */
  frame: string | null;
  /** A project key in the address whose project is not known yet; the app asks the server and renders once it is. */
  pending: string | null;
  /** The Settings tab on show (`agents`), only with the Settings view; null for its first tab. */
  tab: string | null;
}

/** Which key is which id, as far as the page has learned. */
export interface Names {
  projectKey(id: string): string | null;
  projectId(key: string): string | null;
  itemKey(id: string): string | null;
  itemId(key: string): string | null;
}

const segment = (s: string) => encodeURIComponent(s);
const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** The state an address stands for. `search` is the query with or without its `?`. */
export function fromAddress(pathname: string, search: string, names: Names): UrlState {
  const params = new URLSearchParams(search);
  const parts = pathname.split("/").filter(Boolean).map(decode);
  const state: UrlState = { view: "overview", project: null, item: null, arch: null, milestone: null, component: null, memory: null, artifact: null, frame: null, pending: null, tab: null };
  let detail: string | null = null;

  if (parts.length > 0 && ROOT_VIEWS.has(parts[0]!)) {
    state.view = parts[0] as View;
    detail = parts[1] ?? null;
  }
  else if (parts.length > 0 && PROJECT_KEY.test(parts[0]!)) {
    const key = parts[0]!.toUpperCase();
    state.project = names.projectId(key);
    if (!state.project) state.pending = key;
    if (parts[1] && VIEWS.includes(parts[1] as View)) state.view = parts[1] as View;
    detail = parts[2] ?? null;
    if (state.view === "artifacts" && parts[3]) state.frame = parts[3];
  }

  // The older form: what the path does not say, the query may.
  const view = params.get("view") as View | null;
  if (parts.length === 0 && view && VIEWS.includes(view)) state.view = view;
  if (!state.project && !state.pending) state.project = params.get("project");
  if (state.view === "architecture") state.arch = detail ?? params.get("arch");
  if (state.view === "notes") {
    const name = detail ?? params.get("memory");
    state.memory = name === null ? null : name.includes(".") ? name : `${name}.md`;
  }
  if (state.view === "artifacts") state.artifact = detail ?? params.get("artifact");
  if (state.view === "settings") state.tab = detail;
  if (!state.artifact) state.frame = null;
  if (state.view === "architecture" && state.arch === TOUCH_VIEW) {
    state.milestone = params.get("milestone");
    state.component = params.get("component");
  }
  const item = params.get("item");
  state.item = item === null ? null : (names.itemId(item.toUpperCase()) ?? item);
  return state;
}

/** The address for a state: a path and, when it has any, a query. */
export function toAddress(state: UrlState, names: Names): string {
  const params = new URLSearchParams();
  const key = state.project ? names.projectKey(state.project) : state.pending;
  let path = "/";
  if (key) {
    path = `/${key}`;
    if (state.view !== "overview") path += `/${state.view}`;
    if (state.view === "architecture" && state.arch) path += `/${segment(state.arch)}`;
    if (state.view === "notes" && state.memory) path += `/${segment(state.memory.replace(/\.md$/, ""))}`;
    if (state.view === "artifacts" && state.artifact) path += `/${segment(state.artifact)}`;
    if (state.view === "artifacts" && state.artifact && state.frame) path += `/${segment(state.frame)}`;
    if (state.view === "settings" && state.tab) path += `/${segment(state.tab)}`;
  } else if (state.project) {
    // A project whose key is not known (yet): the older form names it by id.
    params.set("project", state.project);
    if (state.view !== "overview") params.set("view", state.view);
    if (state.view === "architecture" && state.arch) params.set("arch", state.arch);
    if (state.view === "notes" && state.memory) params.set("memory", state.memory);
    if (state.view === "artifacts" && state.artifact) params.set("artifact", state.artifact);
  } else if (ROOT_VIEWS.has(state.view)) path = `/${state.view}${state.view === "settings" && state.tab ? `/${segment(state.tab)}` : ""}`;

  if (state.view === "architecture" && state.arch === TOUCH_VIEW) {
    if (state.milestone !== null) params.set("milestone", state.milestone);
    if (state.component) params.set("component", state.component);
  }
  if (state.item) params.set("item", names.itemKey(state.item) ?? state.item);
  return params.size ? `${path}?${params}` : path;
}
