import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  CheckSquare,
  Folders,
  House,
  Keyboard,
  Layers,
  LayoutGrid,
  type LucideIcon,
  Moon,
  Network,
  Plus,
  Search,
  Settings,
  SunMoon,
  X,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { api, type Item, type Project } from "../api";
import { type Command, filterCommands, step } from "../commands";
import { useOverview } from "../queries";
import { FilterBar, SearchResults } from "../vendor/strata";
import { useDismiss } from "./Popover";

interface Props {
  commands: Command[];
  workspaceId: string | null;
  projects: Project[];
  statusLabel: (projectId: string, key: string) => string;
  onOpenItem: (item: Item) => void;
  onClose: () => void;
  /** The open project: offers "<project> only" as a search scope. */
  projectId?: string | null;
}

const GROUPS = ["All", "Commands", "Projects", "Items"] as const;
type Group = (typeof GROUPS)[number];
type Scope = "Everywhere" | "Workspace" | "Project";
type Category = Exclude<Group, "All">;

interface Entry {
  key: string;
  category: Category;
  Icon: LucideIcon;
  label: string;
  /** Mono text after the label (a command's detail). */
  detail?: string | undefined;
  meta?: string | undefined;
  /** A keyboard hint (commands) or a key such as SLT-42 (projects and items). */
  hint?: string | undefined;
  code?: string | null | undefined;
  run: () => void;
}

/** A command's icon, by the kind of command its id names. */
function iconOf(id: string, label: string): LucideIcon {
  if (id === "new") return Plus;
  if (id.startsWith("artifact:")) return Layers;
  if (id.startsWith("move:")) return ArrowRight;
  if (id.startsWith("view:")) return LayoutGrid;
  if (id.startsWith("project:")) return Folders;
  if (id === "home") return House;
  if (id === "theme") return label.includes("dark") ? Moon : SunMoon;
  if (id === "settings") return Settings;
  if (id === "help:shortcuts") return Keyboard;
  if (id === "help:agents") return Network;
  return ArrowRight;
}

/**
 * ⌘K: Strata's search-and-commands dialog. Actions filter as you type; items come from the server's search, across
 * every workspace, the current one, or the open project; Enter runs the action or opens the item.
 */
export function CommandPalette({ commands, workspaceId, projects, statusLabel, onOpenItem, onClose, projectId = null }: Props) {
  const resultsId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<Group>("All");
  const [scope, setScope] = useState<Scope>("Everywhere");
  const [active, setActive] = useState(0);
  const [previous] = useState(() => document.activeElement as HTMLElement | null);
  const overview = useOverview().data;
  useDismiss(dialog, true, onClose);

  const allProjects = overview?.workspaces.flatMap((w) => w.projects.map((p) => ({ project: p, workspace: w }))) ?? [];
  const lookup = (id: string) => allProjects.find((x) => x.project.id === id);
  const workspaceName = overview?.workspaces.find((w) => w.id === workspaceId)?.name ?? "This workspace";
  const projectName = (id: string) => lookup(id)?.project.name ?? projects.find((p) => p.id === id)?.name ?? "";
  const current = projectId ? projectName(projectId) : "";
  const where: { projectId?: string; workspaceId?: string } = scope === "Project" && projectId ? { projectId } : scope === "Workspace" && workspaceId ? { workspaceId } : {};

  const query = q.trim();
  const search = useQuery({
    queryKey: ["items", "palette", where.projectId ?? where.workspaceId ?? "", query],
    queryFn: () => api.searchItems({ ...where, q: query, includeDone: true, limit: 20 }),
    enabled: query.length > 0 && group !== "Commands" && group !== "Projects",
    placeholderData: (prev) => prev,
  });

  // The dialog is modal: the page behind is inert while it is open, and focus returns to where it was.
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal?.();
    input.current?.focus();
    return () => {
      el?.close?.();
      previous?.focus?.();
    };
  }, [previous]);

  const inScope = (id: string) => {
    if (scope === "Project") return id === projectId;
    if (scope === "Workspace") return lookup(id)?.workspace.id === workspaceId;
    return true;
  };
  const entries: Entry[] = filterCommands(commands, q).flatMap((c): Entry[] => {
    if (c.id.startsWith("project:")) {
      const id = c.id.slice("project:".length);
      if (!inScope(id)) return [];
      return [{ key: c.id, category: "Projects", Icon: Folders, label: c.detail ?? c.label, meta: c.meta, code: lookup(id)?.project.key, run: c.run }];
    }
    return [{ key: c.id, category: "Commands", Icon: iconOf(c.id, `${c.label} ${c.detail ?? ""}`), label: c.label, detail: c.detail, meta: c.meta, hint: c.hint, run: c.run }];
  });
  const items: Entry[] = (query ? (search.data ?? []) : []).map((item) => ({
    key: item.id,
    category: "Items",
    Icon: CheckSquare,
    label: item.title,
    meta: [projectName(item.projectId), statusLabel(item.projectId, item.status)].filter(Boolean).join(" · "),
    code: item.key,
    run: () => onOpenItem(item),
  }));
  const order: Category[] = ["Commands", "Projects", "Items"];
  const rows = order.flatMap((cat) => (group === "All" || group === cat ? [...entries, ...items].filter((e) => e.category === cat) : []));
  const index = Math.min(active, Math.max(rows.length - 1, 0));
  const optionId = (i: number) => `${resultsId}-${i}`;

  useLayoutEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [index, q, group, scope]);

  const run = (row: Entry | undefined) => {
    if (!row) return;
    onClose();
    row.run();
  };
  const refocus = () => {
    setActive(0);
    input.current?.focus();
  };

  return (
    <dialog
      ref={dialog}
      aria-label="Search and commands"
      className="st-command-palette"
      onKeyDown={(e) => {
        e.stopPropagation();
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
          e.preventDefault();
          onClose();
          return;
        }
        if (e.target !== input.current) return;
        if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) setActive(step(index, 1, rows.length));
        else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) setActive(step(index, -1, rows.length));
        else if (e.key === "Enter") run(rows[index]);
        else return;
        e.preventDefault();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
    >
      <div>
        <div className="st-palette-search">
          <Search aria-hidden="true" />
          <input
            ref={input}
            role="combobox"
            aria-label="Search Slate"
            aria-expanded="true"
            aria-controls={resultsId}
            aria-activedescendant={rows.length ? optionId(index) : undefined}
            placeholder="Search projects, items and commands…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
          />
          <button type="button" aria-label="Close search" onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>
        <FilterBar>
          {GROUPS.map((g) => (
            <button
              key={g}
              type="button"
              aria-pressed={g === group}
              onClick={() => {
                setGroup(g);
                refocus();
              }}
            >
              {g}
            </button>
          ))}
          {group !== "Commands" && (
            <select
              value={scope}
              aria-label="Search scope"
              onChange={(e) => {
                setScope(e.target.value as Scope);
                refocus();
              }}
            >
              <option value="Everywhere">Everywhere</option>
              {workspaceId && <option value="Workspace">{workspaceName}</option>}
              {projectId && current && <option value="Project">{current} only</option>}
            </select>
          )}
        </FilterBar>
        <SearchResults id={resultsId} count={rows.length}>
          {rows.map((r, i) => (
            <Row key={`${r.category}:${r.key}`} entry={r} id={optionId(i)} selected={i === index} first={rows[i - 1]?.category !== r.category} onHover={() => setActive(i)} onRun={() => run(r)} />
          ))}
          {rows.length === 0 && !search.isFetching && (
            <div className="st-no-results">
              {query ? "No matches here" : "Type to search items"}
              {(query || group !== "All" || scope !== "Everywhere") && (
                <button
                  type="button"
                  onClick={() => {
                    setQ("");
                    setGroup("All");
                    setScope("Everywhere");
                    refocus();
                  }}
                >
                  Clear search and filters
                </button>
              )}
            </div>
          )}
        </SearchResults>
        <div className="st-palette-footer">
          <kbd>↑</kbd>
          <kbd>↓</kbd> Navigate <kbd>↵</kbd> Open <kbd>Esc</kbd> Close{" "}
          <span role="status">
            {search.isFetching && query ? "Searching… " : ""}
            {rows.length} {rows.length === 1 ? "result" : "results"}
          </span>
        </div>
      </div>
    </dialog>
  );
}

function Row({ entry, id, selected, first, onHover, onRun }: { entry: Entry; id: string; selected: boolean; first: boolean; onHover: () => void; onRun: () => void }) {
  const { Icon } = entry;
  return (
    <>
      {first && <h4 aria-hidden="true">{entry.category}</h4>}
      <button
        type="button"
        id={id}
        role="option"
        tabIndex={-1}
        aria-selected={selected}
        onMouseMove={onHover}
        onPointerDown={(e) => e.preventDefault()}
        onClick={onRun}
      >
        <Icon aria-hidden="true" />
        <span>
          {entry.label}
          {entry.detail && <code> {entry.detail}</code>}
        </span>
        {entry.meta && <small>{entry.meta}</small>}
        {entry.hint && <kbd>{entry.hint}</kbd>}
        {entry.code && <code>{entry.code}</code>}
      </button>
    </>
  );
}
