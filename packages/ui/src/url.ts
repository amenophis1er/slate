import { useCallback, useSyncExternalStore } from "react";
import { type Names, type UrlState, type View, fromAddress, toAddress } from "./address";

export type { UrlState, View };

const CHANGE = "slate:navigate";

/** Which key is which id, learned as projects and items load. Keys are kept upper case. */
const projectKeys = new Map<string, string>();
const projectIds = new Map<string, string>();
const itemKeys = new Map<string, string>();
const itemIds = new Map<string, string>();
/** Bumped when something is learned: the same address may then stand for another state (a key now has its id). */
let learned = 0;

const names: Names = {
  projectKey: (id) => projectKeys.get(id) ?? null,
  projectId: (key) => projectIds.get(key.toUpperCase()) ?? null,
  itemKey: (id) => itemKeys.get(id) ?? null,
  itemId: (key) => itemIds.get(key.toUpperCase()) ?? null,
};

type Keyed = { id: string; key: string | null };

function remember(list: Keyed[], keys: Map<string, string>, ids: Map<string, string>): boolean {
  let news = false;
  for (const { id, key } of list) {
    if (!key || keys.get(id) === key) continue;
    keys.set(id, key);
    ids.set(key.toUpperCase(), id);
    news = true;
  }
  return news;
}

/**
 * Tells the address what the page has loaded: projects and items with their keys. An address that named one by a
 * key then resolves to its id, and one that carried an id is rewritten with the key.
 */
export function learn(known: { projects?: Keyed[]; items?: Keyed[]; aliases?: { key: string; id: string }[] }): void {
  let projects = remember(known.projects ?? [], projectKeys, projectIds);
  const items = remember(known.items ?? [], itemKeys, itemIds);
  // A key a project had before: an address may still name it so, and it is written back with the current one.
  for (const { key, id } of known.aliases ?? []) {
    if (projectIds.get(key.toUpperCase()) === id) continue;
    projectIds.set(key.toUpperCase(), id);
    projects = true;
  }
  if (!projects && !items) return;
  learned++;
  tidy();
  window.dispatchEvent(new Event(CHANGE));
}

const here = () => `${location.pathname}${location.search}`;

let cached: { at: string; state: UrlState } | null = null;
function snapshot(): UrlState {
  const at = `${here()}#${learned}`;
  if (cached?.at !== at) cached = { at, state: fromAddress(location.pathname, location.search, names) };
  return cached.state;
}

/** Rewrites the address in its current form, in place: an older link, or an id whose key is now known. */
function tidy(): void {
  const address = toAddress(snapshot(), names);
  if (address !== here()) history.replaceState(null, "", address);
}

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(CHANGE, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(CHANGE, onChange);
  };
}

/**
 * Where an item key (`SLT-42`), an artifact key (`SLT-A3`) or an issue key (`SLT-I3`) written in text leads: the item
 * open over the current view, the artifact in its project's Artifacts, or the issue in its Issues. Null when the key's project is not one the page knows, so text
 * that only looks like a key (`UTF-8`) stays text.
 */
export function keyTarget(key: string): Partial<UrlState> | null {
  const m = /^([A-Za-z]{2,5})-([AI]?)(\d{1,9})$/.exec(key);
  if (!m) return null;
  const project = names.projectId(m[1]!);
  if (!project) return null;
  const upper = key.toUpperCase();
  if (m[2]!.toUpperCase() === "I") return { project, view: "issues", issue: upper, item: null };
  return m[2] ? { project, view: "artifacts", artifact: upper, frame: null, item: null } : { item: upper };
}

/** The address of the current page with `patch` applied, for a link. */
export function hrefOf(patch: Partial<UrlState>): string {
  return toAddress({ ...snapshot(), ...patch }, names);
}

export function navigate(patch: Partial<UrlState>, { replace = false } = {}): void {
  const next = { ...snapshot(), ...patch };
  // Naming a project (or none) settles which one: a key still being looked up no longer stands.
  if ("project" in patch) next.pending = null;
  // An open issue is the project's: another project has its own.
  if (next.project !== snapshot().project && !("issue" in patch)) next.issue = null;
  const address = toAddress(next, names);
  if (address === here()) return;
  history[replace ? "replaceState" : "pushState"](null, "", address);
  window.dispatchEvent(new Event(CHANGE));
}

/** View, project and open item live in the address so reloads and back/forward keep them. */
export function useUrlState(): [UrlState, typeof navigate] {
  const state = useSyncExternalStore(subscribe, snapshot);
  return [state, useCallback(navigate, [])];
}
