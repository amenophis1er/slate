import { Boxes, ChartColumn, Columns3, Files, House, Inbox, Keyboard, Layers, LayoutDashboard, Map as MapIcon, Menu, MessagesSquare, Moon, Network, PanelLeft, Search, Settings, Sun, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { ApiError, type Board, type Project, type WorkspaceWithCounts } from "../api";
import { cardCounts } from "../board";
import { load, save } from "../storage";
import { useTheme } from "../theme";
import type { View } from "../url";
import { useItems } from "../queries";
import type { Pin } from "../pins";
import type { useUpdate } from "../update";
import { FoldedPins, PinButton, PinnedList } from "./Pins";
import pinStyles from "./Pins.module.css";
import { FoldedUpdate, UpdateNotice } from "./UpdateNotice";
import { FoldedWaiting, WaitingCount } from "./Waiting";
import { waitingLine } from "../home";
import { ProjectPicker } from "./ProjectPicker";
import { MinimizedRail, Milestone, MilestoneNavigation, Sidebar, WorkspaceSwitcher } from "../vendor/strata";

export const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl ";

/** A milestone filter in the sidebar: undefined is every item, null the items with no milestone. */
export type MilestoneFilter = string | null | undefined;
export interface MilestoneEntry {
  name: string | null;
  done: number;
  total: number;
}

const PAGES: { id: View; label: string; Icon: typeof House }[] = [
  { id: "overview", label: "Overview", Icon: LayoutDashboard },
  { id: "board", label: "Board", Icon: Columns3 },
  { id: "roadmap", label: "Roadmap", Icon: MapIcon },
  { id: "statistics", label: "Statistics", Icon: ChartColumn },
  { id: "messages", label: "Messages", Icon: MessagesSquare },
  { id: "issues", label: "Issues", Icon: Inbox },
  { id: "architecture", label: "Architecture", Icon: Network },
  { id: "artifacts", label: "Artifacts", Icon: Files },
];

interface Props {
  home: boolean;
  solo: boolean;
  personal: boolean;
  workspaces: WorkspaceWithCounts[];
  workspaceId: string | null;
  project: Project | null;
  projects: Project[];
  boards: Map<string, Board>;
  view: View;
  settingsTab: string | null;
  architecture: boolean;
  artifacts: boolean;
  /** The pinned projects, of every workspace, in the user's order. */
  pins: Pin[];
  /** The open questions to the user, in every project. */
  waiting: number;
  /** Opens a pinned project on the page that is open. */
  onOpenPin: (id: string) => void;
  onPin: (id: string, pinned: boolean | number) => void;
  /** Open issues of the project, beside its Issues page. */
  issues: number;
  /** Questions for the user on the project itself, beside its Messages page. */
  asked: number;
  /** Home's scope: a workspace id, or null for every project. */
  homeScope: string | null;
  /** Home of every project (null), or what is open for one workspace: Home, or the statistics. */
  onHomeScope: (id: string | null) => void;
  onHome: () => void;
  onWorkspace: (id: string) => void;
  onProject: (id: string) => void;
  onView: (view: View) => void;
  onSettings: (tab: string | null) => void;
  onPalette: () => void;
  update: ReturnType<typeof useUpdate>;
  /** The board's milestones, shown while the board is on show. */
  milestones?: MilestoneEntry[];
  milestone?: MilestoneFilter;
  onMilestone?: (filter: MilestoneFilter) => void;
  /** Whether the phone navigation is open; the content behind it is inert. */
  mobile: boolean;
  onMobile: (open: boolean) => void;
}

/** The Index sidebar: home, search, workspace and project, the project's pages, milestones, then settings. */
export function Navigation(props: Props) {
  const { home, solo, personal, workspaces, workspaceId, project, projects, boards, view, settingsTab, mobile, onMobile } = props;
  const theme = useTheme();
  const [collapsed, setCollapsed] = useState(() => load("sidebar") === "folded");
  const [menu, setMenu] = useState<"" | "workspace" | "project">("");
  const [term, setTerm] = useState("");
  const fold = (next: boolean) => {
    setCollapsed(next);
    save("sidebar", next ? "folded" : null);
  };
  const close = () => {
    setMenu("");
    setTerm("");
  };
  const act = (run: () => void) => () => {
    close();
    onMobile(false);
    run();
  };
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [menu]);
  // The phone sheet closes on Escape and returns focus to its opener.
  useEffect(() => {
    if (!mobile) return;
    const opener = document.activeElement as HTMLElement | null;
    document.querySelector<HTMLElement>(".st-project-sidebar .st-mobile-close")?.focus();
    const wide = window.matchMedia("(min-width: 801px)");
    const onWide = () => wide.matches && onMobile(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !menu) {
        e.stopPropagation();
        onMobile(false);
      }
    };
    wide.addEventListener("change", onWide);
    window.addEventListener("keydown", onKey, true);
    return () => {
      wide.removeEventListener("change", onWide);
      window.removeEventListener("keydown", onKey, true);
      opener?.focus?.();
    };
  }, [mobile, menu, onMobile]);

  const workspace = workspaces.find((w) => w.id === workspaceId);
  const key = project?.key ?? "";
  const match = (s: string) => s.toLowerCase().includes(term.trim().toLowerCase());
  const pages = PAGES.filter((p) => (personal ? p.id === "artifacts" : (props.architecture || p.id !== "architecture") && (props.artifacts || p.id !== "artifacts")));
  const where = home ? "Slate" : `${solo || !workspace ? "" : `${workspace.name} / `}${project?.name ?? workspace?.name ?? ""}`;
  /** What a button that shows how many questions wait is called; its own words while none do. */
  const withWaiting = (label: string) => (props.waiting > 0 ? `${label}, ${waitingLine(props.waiting)}` : undefined);
  const projectCount = workspaces.reduce((n, w) => n + w.projectCount, 0);
  const settingsPage = view === "settings" && settingsTab !== "shortcuts";
  /** Open items, preceded by the ones in motion when there are any: `24`, or `2·24` for a busy project. */
  const workload = (p: Project) => {
    const { active, open } = cardCounts(boards.get(p.id));
    return active > 0 ? `${active}·${open}` : String(open);
  };

  const current = home ? null : (project?.id ?? null);
  const pinned = (id: string) => props.pins.some((p) => p.id === id);
  const pinnedList = <PinnedList pins={props.pins} current={current} onOpen={(id) => act(() => props.onOpenPin(id))()} onPin={props.onPin} />;
  const pinButton = project && !project.archived && <PinButton name={project.name} pinned={pinned(project.id)} onPin={(on) => props.onPin(project.id, on)} />;

  return (
    <>
      <div className="st-mobile-header">
        <button type="button" title="Open navigation" aria-label={withWaiting(`Open navigation · ${where}`) ?? `Open navigation · ${where}`} onClick={() => onMobile(true)}>
          <Menu aria-hidden />
          <span aria-hidden="true">{where}</span>
          <WaitingCount count={props.waiting} />
        </button>
        <button type="button" aria-label="Search and commands" onClick={props.onPalette}>
          <Search aria-hidden />
        </button>
      </div>
      {collapsed && (
        <div className={pinStyles.strip}>
          <button type="button" className="st-expand" aria-label="Expand sidebar" onClick={() => fold(false)}>
            <PanelLeft aria-hidden />
            {home ? "Projects" : (project?.name ?? "Projects")}
          </button>
          <FoldedWaiting count={props.waiting} onOpen={props.onHome} />
          <FoldedPins pins={props.pins} current={current} onOpen={props.onOpenPin} />
          <FoldedUpdate update={props.update} onOpen={() => fold(false)} />
        </div>
      )}
      {mobile && <button type="button" className="st-mobile-cover" tabIndex={-1} aria-label="Close navigation" onClick={() => onMobile(false)} />}
      <Sidebar mobile={mobile} collapsed={collapsed}>
        <div className="st-sidebar-header">
          <button type="button" className="st-brand" title="Home (g h)" aria-current={home && view !== "statistics" ? "page" : undefined} onClick={act(props.onHome)}>
            <Layers aria-hidden />
            Slate
          </button>
          <button type="button" className="st-theme-button" aria-label={`Switch to ${theme.dark ? "light" : "dark"} mode`} title={`Switch to ${theme.dark ? "light" : "dark"} mode`} onClick={theme.toggle}>
            {theme.dark ? <Sun aria-hidden /> : <Moon aria-hidden />}
          </button>
          <button type="button" className="st-fold" aria-label="Collapse sidebar" title="Collapse sidebar" onClick={() => fold(true)}>
            <PanelLeft aria-hidden />
          </button>
          <button type="button" className="st-mobile-close" aria-label="Close menu" onClick={() => onMobile(false)}>
            <X aria-hidden />
          </button>
        </div>
        <button type="button" className="st-palette-trigger" aria-label="Search and commands" onClick={act(props.onPalette)}>
          <Search aria-hidden />
          Search
          <kbd aria-hidden="true" data-hint={`${MOD}K`} />
        </button>
        {menu && <button type="button" tabIndex={-1} className="st-click-away" aria-label="Dismiss choices" onClick={close} />}
        {home ? (
          <div className="st-sidebar-links st-home-links">
            <button type="button" aria-current={props.homeScope === null && view !== "statistics" ? "page" : undefined} aria-label={withWaiting(`All projects, ${projectCount}`)} onClick={act(() => props.onHomeScope(null))}>
              <House aria-hidden />
              All projects
              <WaitingCount count={props.waiting} />
              <code>{projectCount}</code>
            </button>
            <button type="button" aria-current={view === "statistics" ? "page" : undefined} onClick={act(() => props.onView("statistics"))}>
              <ChartColumn aria-hidden />
              Statistics
            </button>
            {pinnedList}
            {workspaces.length > 1 && <h4>Workspaces</h4>}
            {workspaces.length > 1 &&
              workspaces.map((w) => (
                <button key={w.id} type="button" aria-current={props.homeScope === w.id ? (view === "statistics" ? "true" : "page") : undefined} onClick={act(() => props.onHomeScope(w.id))}>
                  <Boxes aria-hidden />
                  {w.name}
                  <code>{w.projectCount}</code>
                </button>
              ))}
          </div>
        ) : (
          <>
            <button type="button" className="st-all-link" aria-label={withWaiting("All projects")} onClick={act(props.onHome)}>
              <House aria-hidden />
              All projects
              <WaitingCount count={props.waiting} />
            </button>
            {pinnedList}
            {!personal && (
              <div className={pinStyles.named}>
                <WorkspaceSwitcher
                  name={workspace?.name ?? "No workspace"}
                  caption={solo && key ? `Workspace · ${key}` : "Workspace"}
                  open={menu === "workspace"}
                  term={term}
                  search={setTerm}
                  onToggle={() => {
                    setTerm("");
                    setMenu(menu === "workspace" ? "" : "workspace");
                  }}
                  options={workspaces
                    .filter((w) => match(w.name))
                    .map((w) => ({
                      id: w.id,
                      label: w.name,
                      detail: `${w.projectCount} ${w.projectCount === 1 ? "project" : "projects"}`,
                      selected: w.id === workspaceId,
                      select: act(() => props.onWorkspace(w.id)),
                    }))}
                  onManage={act(() => props.onSettings("workspace"))}
                  manageLabel="Manage workspaces"
                />
                {solo && pinButton}
              </div>
            )}
            {!solo && !personal && project && (
              <div className={pinStyles.named}>
                <ProjectPicker
                  name={project.name}
                  caption={key ? `Project · ${key}` : "Project"}
                  open={menu === "project"}
                  term={term}
                  search={setTerm}
                  onToggle={() => {
                    setTerm("");
                    setMenu(menu === "project" ? "" : "project");
                  }}
                  options={projects
                    .filter((p) => (!p.archived || p.id === project.id) && (match(p.name) || match(p.key ?? "")))
                    .map((p) => ({
                      id: p.id,
                      label: p.name,
                      detail: workload(p),
                      selected: p.id === project.id,
                      pinned: p.archived ? null : pinned(p.id),
                      select: act(() => props.onProject(p.id)),
                    }))}
                  onPin={props.onPin}
                  onManage={act(props.onHome)}
                />
                {pinButton}
              </div>
            )}
            {project && (
              <div className="st-sidebar-links">
                {pages.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    aria-current={view === id ? "page" : undefined}
                    aria-label={id === "issues" && props.issues > 0 ? `Issues, ${props.issues} open` : id === "messages" && props.asked > 0 ? `Messages, ${waitingLine(props.asked)}` : undefined}
                    onClick={act(() => props.onView(id))}
                  >
                    <Icon aria-hidden />
                    {label}
                    {id === "issues" && props.issues > 0 && <code>{props.issues}</code>}
                    {id === "messages" && <WaitingCount count={props.asked} />}
                  </button>
                ))}
                {props.milestones && props.milestones.length > 0 && props.onMilestone && (
                  <MilestoneNavigation>
                    <div className="st-filters">
                      <Milestone
                        name="All milestones"
                        done={props.milestones.reduce((n, m) => n + m.done, 0)}
                        total={props.milestones.reduce((n, m) => n + m.total, 0)}
                        selected={props.milestone === undefined}
                        onSelect={() => props.onMilestone?.(undefined)}
                      />
                      {props.milestones.map((m) => (
                        <Milestone
                          key={m.name ?? "\0none"}
                          name={m.name ?? "No milestone"}
                          done={m.done}
                          total={m.total}
                          selected={props.milestone === m.name}
                          onSelect={() => props.onMilestone?.(props.milestone === m.name ? undefined : m.name)}
                        />
                      ))}
                    </div>
                  </MilestoneNavigation>
                )}
              </div>
            )}
          </>
        )}
        <UpdateNotice update={props.update} />
        <div className="st-utilities">
          {!home && !solo && !personal && (
            <button type="button" aria-current={view === "workspace" ? "page" : undefined} onClick={act(() => props.onView("workspace"))}>
              <Boxes aria-hidden />
              Workspace
            </button>
          )}
          <div>
            <button type="button" aria-current={settingsPage ? "page" : undefined} onClick={act(() => props.onSettings(null))}>
              <Settings aria-hidden />
              Settings
            </button>
            <button
              type="button"
              title="Keyboard shortcuts (?)"
              aria-label="Keyboard shortcuts"
              aria-current={view === "settings" && settingsTab === "shortcuts" ? "page" : undefined}
              onClick={act(() => props.onSettings("shortcuts"))}
            >
              <Keyboard aria-hidden />
            </button>
          </div>
        </div>
      </Sidebar>
    </>
  );
}

/** A page's own scroll container inside the Index content column. */
export function Page({ children, flush = false }: { children: ReactNode; flush?: boolean }) {
  return <div className={flush ? "slate-page slate-page-flush" : "slate-page"}>{children}</div>;
}

/**
 * Items minimised from their sheet, along the bottom of the content: a click opens one again, × lets it go (the item
 * stays). Each entry follows its item live; one deleted meanwhile leaves by itself.
 */
export function Rail({ ids, onOpen, onRemove }: { ids: string[]; onOpen: (id: string, projectId: string) => void; onRemove: (id: string) => void }) {
  const results = useItems(ids);
  const gone = ids.filter((_, i) => results[i]?.error instanceof ApiError && (results[i]?.error as ApiError).status === 404).join(",");
  useEffect(() => {
    for (const id of gone ? gone.split(",") : []) onRemove(id);
  }, [gone, onRemove]);
  const entries = results.flatMap((r) => {
    if (!r.data) return [];
    const { id, key, title, projectId } = r.data;
    const cut = key ? key.lastIndexOf("-") : -1;
    return [{ id: cut > 0 ? key!.slice(cut + 1) : id.slice(0, 6), code: cut > 0 ? key!.slice(0, cut) : "Item", title, itemId: id, projectId }];
  });
  return <MinimizedRail items={entries} restore={(e) => onOpen(e.itemId, e.projectId)} dismiss={(e) => onRemove(e.itemId)} />;
}
