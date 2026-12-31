import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, type Board as BoardData, type Item, api } from "../api";
import { useExit } from "../flip";
import { questionsWaiting } from "../home";
import { useLiveEvents } from "../live";
import { isEditable, useKeys } from "../keys";
import { summarize } from "../overview";
import { pinList } from "../pins";
import { type BoardView, IndexContent, IndexRoot, IndexScreen, PageSurface } from "../vendor/strata";
import type { Command } from "../commands";
import { useArchitecture, useArchitectureStatus, useArtifacts, useBoard, useBoards, useIssues, useItem, useMoveItem, useOverview, usePinProject, useProject, useProjectCommits, useProjectMessages, useProjects, useWorkspaces } from "../queries";
import { load, save } from "../storage";
import { useTheme } from "../theme";
import { useUpdate } from "../update";
import { TOUCH_VIEW, type TouchScope, commitStamp, scopeParam } from "../touch";
import { type View, learn, useUrlState } from "../url";
import styles from "./App.module.css";
import { Artifacts, GoneNotices, names, NEW_KINDS, newArtifact } from "./Artifacts";
import { Architecture, ArchitectureEmpty } from "./Architecture";
import { Board, BoardKeys } from "./Board";
import { CommitIndex } from "./Commits";
import { CardNotices } from "./CardNotices";
import { CommandPalette } from "./CommandPalette";
import { Drawer } from "./Drawer";
import { FirstRun } from "./FirstRun";
import { Home } from "./Home";
import { useItemLayout, useTray } from "../itemLayout";
import { NoticeBar } from "./NoticeBar";
import { Issues } from "./Issues";
import { type Drafts, NO_DRAFTS, Thread } from "./Thread";
import { Overview } from "./Overview";
import { Roadmap } from "./Roadmap";
import { Settings } from "./Settings";
import { Statistics } from "./Statistics";
import { ErrorBoundary, Loading, Trouble } from "./Trouble";
import { UpdateNotice } from "./UpdateNotice";
import { WorkspaceView } from "./WorkspaceView";
import { type MilestoneFilter, Navigation, Page, Rail } from "./Shell";

const NO_COMMITS = {};

export function App() {
  const [url, go] = useUrlState();
  const workspaces = useWorkspaces();
  const overview = useOverview();
  const project = useProject(url.project);
  const [storedWorkspace, setStoredWorkspace] = useState(() => load("workspace"));
  const [selectedId, setSelectedId] = useState<string | null>(url.item);
  const [blockerRequest, setBlockerRequest] = useState(0);
  const [itemLayout, setItemLayout] = useItemLayout();
  const tray = useTray();
  // An item opened again, from its chip or anywhere else, leaves the tray.
  useEffect(() => {
    if (url.item) tray.remove(url.item);
  }, [url.item, tray.remove]);
  const [palette, setPalette] = useState(false);
  const [createPending, setCreatePending] = useState(false);
  /** The palette asked for a new project: its form, in settings, takes the focus. */
  const [newProject, setNewProject] = useState(false);
  const newProjectFocused = useCallback(() => setNewProject(false), []);
  /** The milestone a ribbon click asked the roadmap to show; `at` re-triggers a repeat click. */
  const [milestoneTarget, setMilestoneTarget] = useState<{ name: string | null; at: number } | null>(null);
  const theme = useTheme();
  const update = useUpdate();
  /** Home lists every project, or one workspace's. */
  const [homeScope, setHomeScope] = useState<string | null>(null);
  const [mobileNav, setMobileNav] = useState(false);
  /** The board's milestone filter, per project: it resets when the project changes. */
  const [milestoneFilter, setMilestoneFilter] = useState<{ project: string | null; value: MilestoneFilter }>({ project: null, value: undefined });
  const milestone = milestoneFilter.project === url.project ? milestoneFilter.value : undefined;
  const [boardView, setBoardView] = useState<BoardView>(() => {
    const stored = load("boardView");
    return stored === "List" || stored === "Table" ? stored : "Kanban";
  });
  const chooseBoardView = (next: BoardView) => {
    setBoardView(next);
    save("boardView", next === "Kanban" ? null : next);
  };
  const move = useMoveItem();
  const qc = useQueryClient();

  // The personal space's workspace is slate's own: not listed with the user's, nor picked for them.
  const userWorkspaces = (workspaces.data ?? []).filter((w) => !w.personal);
  /** The open project is the personal space: a space of artifacts, with no board. */
  const personal = project.data?.personal === true;
  const known = (id: string | null) => (id && userWorkspaces.some((w) => w.id === id) ? id : null);
  const workspaceId = project.data?.workspaceId ?? known(storedWorkspace) ?? userWorkspaces[0]?.id ?? null;
  const projects = useProjects(workspaceId);
  const projectList = projects.data ?? [];
  /** A workspace that is one project: no sidebar, no Workspace tab. */
  const solo = projectList.length === 1;
  const pins = pinList(overview.data);
  const pinMutation = usePinProject();
  const pin = (id: string, pinned: boolean | number) => pinMutation.mutate({ id, pinned });
  /** The project just opened from its pin: where it has no page like the one that was open, its board opens. */
  const pinOpened = useRef<string | null>(null);
  const boardQueries = useBoards(projectList.map((p) => p.id));
  const boards = new Map<string, BoardData>();
  for (const q of boardQueries) if (q.data) boards.set(q.data.project.id, q.data);
  const board = useBoard(url.project);
  const commitIndex = useProjectCommits(url.project);
  const architecture = useArchitecture(url.project);
  const views = architecture.data ?? [];
  const archStatus = useArchitectureStatus(url.project);
  // The tab shows when the project has views, or could: a TypeScript or JavaScript project gets them generated.
  const archTab = views.length > 0 || archStatus.data?.supported === true;
  const artifacts = useArtifacts(url.project);
  const artifactsTab = personal || (artifacts.data?.length ?? 0) > 0;
  // The personal space holds no work to report on, so it has no inbox.
  const issues = useIssues(project.data && !personal ? project.data.id : null);
  const messages = useProjectMessages(project.data && !personal ? project.data.id : null);
  /** What is being written on each project itself: another page and back does not lose it. */
  const [drafts, setDrafts] = useState<Record<string, Drafts>>({});
  /** An open artifact takes the whole window: no header, no sidebar, only its own bar and a way back. */
  const immersive = url.view === "artifacts" && !!url.project && !!url.artifact;
  const noWorkspaces = workspaces.data !== undefined && userWorkspaces.length === 0 && !personal;
  const view = url.view;
  const firstRun = noWorkspaces && view !== "settings";
  // The root URL, with no project, is Home; Workspace and Settings work without a project.
  const home = !firstRun && !url.project && view !== "settings" && view !== "workspace" && view !== "statistics";
  /** The statistics of several projects: beside Home, with its sidebar. */
  const together = !firstRun && !url.project && view === "statistics";
  /** slate's folders that stayed after a delete in Settings, on show there until another page or project is opened. */
  const [kept, setKept] = useState<string[]>([]);
  useEffect(() => {
    if (view !== "settings" || url.project) setKept([]);
  }, [view, url.project]);
  // Every workspace's events, in every tab through one stream (see live.ts): the first workspace an agent creates shows too.
  useLiveEvents(true);

  useEffect(() => {
    if (project.data && !project.data.personal && project.data.workspaceId !== storedWorkspace) {
      setStoredWorkspace(project.data.workspaceId);
      save("workspace", project.data.workspaceId);
    }
  }, [project.data, storedWorkspace]);

  useEffect(() => {
    if (project.error instanceof ApiError && project.error.status === 404) go({ project: null, item: null }, { replace: true });
  }, [project.error, go]);

  /** Where a page that the project does not have leads. */
  const otherwise = (): View => (url.project !== null && pinOpened.current === url.project ? "board" : "overview");

  // The Architecture tab exists only while the project has views or can have them; a URL naming it otherwise goes to the Overview.
  useEffect(() => {
    if (view === "architecture" && architecture.data?.length === 0 && archStatus.data && !archStatus.data.supported) go({ view: otherwise() }, { replace: true });
  }, [view, architecture.data, archStatus.data, go]);

  // And the Artifacts tab; an artifact that is gone (deleted while open, or a stale link) closes to the list.
  useEffect(() => {
    // The personal space is its artifacts: any other view of it is the list.
    if (personal && view !== "artifacts" && view !== "settings") return go({ view: "artifacts" }, { replace: true });
    if (view !== "artifacts" || !artifacts.data) return;
    if (artifacts.data.length === 0 && !personal) go({ view: otherwise() }, { replace: true });
    else if (url.artifact) {
      const ref = url.artifact;
      const open = artifacts.data.find((a) => names(a, ref));
      if (!open) {
        // A key it had before it moved to another project opens it there; anything else closes to the list.
        let stale = false;
        api.artifact(ref).then(
          (moved) => {
            if (!stale) go(moved.projectId !== project.data?.id ? { project: moved.projectId, artifact: moved.key ?? moved.id } : { artifact: null }, { replace: true });
          },
          () => {
            if (!stale) go({ artifact: null }, { replace: true });
          },
        );
        return () => {
          stale = true;
        };
      }
      // The address names it by its key, whatever the link used.
      else if (open.key && url.artifact !== open.key) go({ artifact: open.key }, { replace: true });
    }
  }, [view, artifacts.data, url.artifact, personal, project.data?.id, go]);

  useEffect(() => {
    if (url.item) setSelectedId(url.item);
  }, [url.item]);

  // The address names projects and items by their keys; it learns which is which as they load.
  useEffect(() => {
    if (overview.data) learn({ projects: overview.data.workspaces.flatMap((w) => w.projects) });
  }, [overview.data]);
  useEffect(() => {
    if (project.data) learn({ projects: [project.data] });
  }, [project.data]);
  useEffect(() => {
    if (board.data) learn({ items: board.data.columns.flatMap((c) => c.items) });
  }, [board.data]);
  // Once the page a pin opened is there, or its board instead, a later redirect is not the pin's.
  useEffect(() => {
    if (view === "artifacts" ? (artifacts.data?.length ?? 0) > 0 : view !== "architecture" || archTab) pinOpened.current = null;
  }, [view, url.project, artifacts.data, archTab]);
  // A link opened cold names its project by a key the page has not met: the server says which project that is.
  const named = useProject(url.pending);
  useEffect(() => {
    if (named.data) learn({ projects: [named.data], aliases: url.pending ? [{ key: url.pending, id: named.data.id }] : [] });
    else if (url.pending && named.error instanceof ApiError && named.error.status === 404) go({ project: null, item: null, view: "overview" }, { replace: true });
  }, [named.data, named.error, url.pending, go]);
  // Likewise ?item=SLT-42: once the item loads its id is known, and a link that named only the item gets its project.
  const opened = useItem(url.item);
  useEffect(() => {
    if (!opened.data) return;
    const byKey = opened.data.id !== url.item;
    learn({ items: [opened.data] });
    if (byKey && !url.project && !url.pending) go({ project: opened.data.projectId }, { replace: true });
  }, [opened.data, url.item, url.project, url.pending, go]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      setPalette((open) => !open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const goHome = () => go({ project: null, item: null, view: "overview" });
  // `g h` goes home: g arms for a second, h fires.
  const armedG = useRef(0);
  useKeys((e) => {
    if (e.key === "g") {
      armedG.current = e.timeStamp;
      return;
    }
    if (e.key === "h" && armedG.current && e.timeStamp - armedG.current < 1000) {
      armedG.current = 0;
      goHome();
      return;
    }
    armedG.current = 0;
    if (e.key === "?") {
      go({ view: "settings", tab: "shortcuts", item: null });
      return;
    }
    if (e.key === "m" && url.item && view !== "settings") {
      minimise(url.item);
      return;
    }
    if (e.key !== "Escape") return false;
    if (url.item) go({ item: null });
    else if (view === "issues" && url.issue) {
      // What has the focus may go with it: it goes to the row's own button.
      document.querySelector<HTMLElement>('[data-issue] > button[aria-expanded="true"]')?.focus();
      go({ issue: null });
    }
    else if (immersive) return false;
    else if (selectedId) setSelectedId(null);
    else return false;
  });

  /** From a pin: the project on the page that is open, with nothing of the last one's on it; its board from Home and Settings. */
  const openPin = (id: string) => {
    if (id === url.project && view !== "settings" && view !== "workspace") return;
    pinOpened.current = id;
    setSelectedId(null);
    go({ project: id, item: null, arch: null, milestone: null, component: null, artifact: null, frame: null, tab: null, view: home || view === "settings" || view === "workspace" ? "board" : view });
  };
  // `g 1` to `g 9` open a pin. Ahead of the page's own keys: on the board a digit alone moves the selected card.
  const openAt = useRef<(at: number) => void>(() => {});
  openAt.current = (at) => {
    const found = pins[at];
    if (found) openPin(found.id);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!armedG.current || !/^[1-9]$/.test(e.key) || e.metaKey || e.ctrlKey || e.altKey || isEditable(e.target)) return;
      const inTime = e.timeStamp - armedG.current < 1000;
      armedG.current = 0;
      if (!inTime) return;
      e.preventDefault();
      openAt.current(Number(e.key) - 1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const firstProjectOf = (id: string) => overview.data?.workspaces.find((w) => w.id === id)?.projects.find((p) => !p.archived) ?? null;
  const rememberWorkspace = (id: string) => {
    setStoredWorkspace(id);
    save("workspace", id);
  };
  /** From the switcher: open the workspace's first project in the current view, or Home when it has none. */
  const selectWorkspace = (id: string) => {
    rememberWorkspace(id);
    if (id === workspaceId && !home) return;
    if (view === "settings") return go({ project: null, item: null });
    const first = firstProjectOf(id);
    go({ project: first?.id ?? null, item: null, view: first ? view : "overview" });
  };
  /** From a Home heading: the Workspace view, with the first project selected so Board and Roadmap have one. */
  const openWorkspace = (id: string) => {
    rememberWorkspace(id);
    go({ project: firstProjectOf(id)?.id ?? null, item: null, view: "workspace" });
  };
  const openItem = (id: string, options?: { blocker?: boolean }) => {
    setSelectedId(id);
    if (options?.blocker) setBlockerRequest((n) => n + 1);
    go({ item: url.item === id && !options?.blocker ? null : id });
  };
  /** Parks the open item in the tray and closes it. */
  const minimise = (id: string) => {
    tray.park(id);
    go({ item: null });
  };
  const openFound = (item: Item) => {
    setSelectedId(item.id);
    go({ project: item.projectId, item: item.id, view: url.view === "settings" ? "board" : url.view });
  };

  const showMilestone = (name: string | null) => {
    setMilestoneTarget({ name, at: Date.now() });
    go({ view: "roadmap", item: null });
  };
  /** From the drawer's Components field: the touch map of the item's milestone, with the component highlighted. */
  const showComponent = (projectId: string, scope: TouchScope, component: string) =>
    go({ project: projectId, view: "architecture", arch: TOUCH_VIEW, milestone: scopeParam(scope), component });
  const selectProject = (id: string) => go({ project: id, item: null, view: view === "settings" || view === "workspace" ? "overview" : view });
  const statusLabel = (projectId: string, key: string) =>
    boards.get(projectId)?.columns.find((c) => c.key === key)?.label ?? key.replace(/_/g, " ");
  const commands = paletteCommands();
  const [drawerId, drawerLeaving] = useExit(url.item && workspaceId && view !== "settings" ? url.item : null, 200);

  function paletteCommands(): Command[] {
    const list: Command[] = [];
    if (project.data) {
      const where = project.data.id;
      for (const { kind, label } of NEW_KINDS) {
        list.push({ id: `artifact:${kind}`, label: `New artifact: ${label.toLowerCase()}`, run: () => void newArtifact(qc, where, kind).then((a) => go({ view: "artifacts", artifact: a.key ?? a.id, item: null })) });
      }
    }
    if (project.data && !personal) {
      list.push({
        id: "new",
        label: "New item",
        hint: "n",
        run: () => {
          go({ view: "board" });
          setCreatePending(true);
        },
      });
    }
    const columns = board.data?.columns ?? [];
    const selected = columns.flatMap((c) => c.items).find((i) => i.id === selectedId);
    if (selected && board.data) {
      const projectId = board.data.project.id;
      columns.forEach((c, i) => {
        if (c.key === selected.status) return;
        list.push({
          id: `move:${c.key}`,
          label: `Move selected card to ${c.label}`,
          ...(i < 9 ? { hint: String(i + 1) } : {}),
          run: () => move.mutate({ id: selected.id, projectId, status: c.key, position: "bottom" }),
        });
      });
    }
    for (const [id, label] of [["overview", "Overview"], ["board", "Board"], ["roadmap", "Roadmap"], ["statistics", "Statistics"], ["messages", "Messages"], ["issues", "Issues"], ["architecture", "Architecture"], ["artifacts", "Artifacts"], ["workspace", "Workspace"]] as [View, string][]) {
      if (id === "architecture" && !archTab) continue;
      if (id === "artifacts" && !artifactsTab) continue;
      if (id !== view && (url.project || id === "workspace" || id === "statistics")) list.push({ id: `view:${id}`, label: `Switch to ${label} view`, run: () => go({ view: id }) });
    }
    if (url.project && project.data && !project.data.archived) {
      const { id, name } = project.data;
      const isPinned = pins.some((p) => p.id === id);
      if (isPinned || !personal) list.push({ id: "pin", label: isPinned ? "Unpin this project" : "Pin this project", detail: name, run: () => pin(id, !isPinned) });
    }
    if (!home) list.push({ id: "home", label: "Go home", hint: "g h", run: goHome });
    const all = overview.data?.workspaces ?? [];
    for (const w of all) {
      for (const p of w.projects) {
        if (p.archived || p.id === url.project) continue;
        const at = pins.findIndex((x) => x.id === p.id);
        list.push({ id: `project:${p.id}`, label: "Switch to project", detail: p.name, ...(at >= 0 && at < 9 ? { hint: `g ${at + 1}` } : {}), ...(all.length > 1 ? { meta: w.name } : {}), run: () => selectProject(p.id) });
      }
    }
    list.push({ id: "theme", label: "Toggle theme", detail: theme.dark ? "light" : "dark", run: theme.toggle });
    if (userWorkspaces.length > 0) {
      list.push({
        id: "new-project",
        label: "New project",
        run: () => {
          setNewProject(true);
          // The personal space's workspace takes no projects: from there, the user's own.
          go({ view: "settings", tab: "workspace", item: null, ...(personal ? { project: null } : {}) });
        },
      });
    }
    if (view !== "settings") list.push({ id: "settings", label: "Open settings", run: () => go({ view: "settings", tab: null }) });
    list.push({ id: "help:agents", label: "Help: connect an agent, slash commands and MCP tools", run: () => go({ view: "settings", tab: "agents", item: null }) });
    list.push({ id: "help:shortcuts", label: "Help: keyboard shortcuts", run: () => go({ view: "settings", tab: "shortcuts", item: null }) });
    return list;
  }

  // Nothing is drawn while the address's project is being looked up: not Home, which it is not.
  if (url.pending) return <IndexRoot appearance={theme.appearance} className={styles.root} />;

  const milestones = board.data && view === "board" ? summarize(board.data).milestones.map((m) => ({ name: m.name, done: m.counts.done, total: m.total })) : undefined;
  const drawer = drawerId && workspaceId && (
    <Drawer
      itemId={drawerId}
      leaving={drawerLeaving}
      workspaceId={workspaceId}
      projects={projectList}
      blockerRequest={blockerRequest}
      onOpen={(id) => openItem(id)}
      onComponent={views.length > 0 ? showComponent : undefined}
      onArtifact={(projectId, artifact) => go({ project: projectId, view: "artifacts", artifact, item: null })}
      onClose={() => go({ item: null })}
      layout={itemLayout}
      onLayout={setItemLayout}
      onMinimise={() => minimise(drawerId)}
    />
  );
  const content = (
    <ErrorBoundary resetKey={`${location.pathname}${location.search}`}>
      <GoneNotices />
      {(!drawer || drawerLeaving) && <CardNotices openId={null} />}
      {firstRun && <Page><FirstRun onCreated={selectWorkspace} /></Page>}
      {home && overview.data && (
        <Page>
          <Home overview={overview.data} onPersonal={(id, artifact) => go({ project: id, view: "artifacts", artifact: artifact ?? null, item: null })} onProject={(id) => go({ project: id, item: null, view: "overview" })} onWorkspace={openWorkspace} onMessages={(id) => go({ project: id, item: null, view: "messages" })} onItem={(id, item) => go({ project: id, item, view: "board" })} scope={homeScope} onPin={pin} onBoard={(id) => go({ project: id, item: null, view: "board" })} />
        </Page>
      )}
      {!firstRun && view === "overview" && url.project && board.data && (
        <Page>
          <Overview board={board.data} onOpen={(id) => openItem(id)} onMilestone={showMilestone} onMessages={() => go({ view: "messages" })} />
        </Page>
      )}
      {!firstRun && view === "board" && url.project && board.data && (
        <Page>
          <Board
            board={board.data}
            selectedId={selectedId}
            createPending={createPending}
            onCreateStarted={() => setCreatePending(false)}
            onSelect={setSelectedId}
            onOpen={openItem}
            view={boardView}
            onView={chooseBoardView}
            milestone={milestone}
            onMilestone={(value) => setMilestoneFilter({ project: url.project, value })}
          />
          <BoardKeys columns={board.data.columns.length} />
        </Page>
      )}
      {!firstRun && view === "roadmap" && url.project && board.data && (
        <Page>
          <Roadmap
            board={board.data}
            selectedId={url.item}
            target={milestoneTarget}
            onOpen={(id) => openItem(id)}
            onBoard={(m) => {
              setMilestoneFilter({ project: url.project, value: m });
              go({ view: "board", item: null });
            }}
          />
        </Page>
      )}
      {!firstRun && view === "statistics" && (url.project ? project.data && !personal : true) && (
        <Page>
          <Statistics
            key={url.project ?? homeScope ?? ""}
            project={project.data ?? null}
            workspace={userWorkspaces.find((w) => w.id === homeScope) ?? null}
            onItem={(id, item) => (id === url.project ? openItem(item) : go({ project: id, item, view: "board" }))}
            onProject={(id) => go({ project: id, item: null, view: "statistics" })}
          />
        </Page>
      )}
      {!firstRun && view === "messages" && url.project && project.data && !personal && (
        <Page>
          <PageSurface kind="planning">
            <Thread
              key={project.data.id}
              itemId={null}
              projectId={project.data.id}
              drafts={drafts[project.data.id] ?? NO_DRAFTS}
              onDrafts={(change) => {
                const { id } = project.data!;
                setDrafts((all) => ({ ...all, [id]: typeof change === "function" ? change(all[id] ?? NO_DRAFTS) : change }));
              }}
            />
          </PageSurface>
        </Page>
      )}
      {!firstRun && view === "issues" && url.project && project.data && !personal && (
        <Page>
          <Issues
            key={url.project}
            project={project.data}
            issues={issues.data}
            error={issues.error}
            onRetry={() => void issues.refetch()}
            board={board.data}
            projects={projectList}
            open={url.issue}
            onOpen={(issue) => go({ issue })}
            onMoved={(to) => go(to, { replace: true })}
            onItem={(id) => openItem(id)}
          />
        </Page>
      )}
      {!firstRun && view === "architecture" && url.project && architecture.data?.length === 0 && <Page><ArchitectureEmpty projectId={url.project} /></Page>}
      {!firstRun && view === "architecture" && url.project && project.data && views.length > 0 && (
        <Page>
          <Architecture
            projectId={url.project}
            root={project.data.path}
            views={views}
            name={url.arch}
            onName={(name) => go({ arch: name })}
            board={board.data}
            commits={commitStamp(commitIndex.data?.items)}
            milestone={url.milestone}
            component={url.component}
            onScope={(scope) => go({ milestone: scopeParam(scope), component: null }, { replace: true })}
          />
        </Page>
      )}
      {!firstRun && view === "artifacts" && url.project && !artifacts.data && (
        <Page>{artifacts.error ? <Trouble title="The artifacts did not load" detail={artifacts.error.message} onRetry={() => void artifacts.refetch()} /> : <Loading what={url.artifact ? "the artifact" : "the artifacts"} />}</Page>
      )}
      {!firstRun && view === "artifacts" && url.project && artifacts.data && (
        <Page flush={immersive}>
          <Artifacts projectId={url.project} personal={personal} cdns={project.data?.artifactCdns === true} artifacts={artifacts.data} open={url.artifact} covered={!!url.item} frame={url.frame} onFrame={(frame) => go({ frame })} onOpen={(artifact) => go({ artifact, frame: null })} onItem={(id) => openItem(id)} />
        </Page>
      )}
      {!firstRun && view === "workspace" && (
        <Page>
          <WorkspaceView
            projects={projectList}
            boards={boards}
            selectedId={url.item}
            onOpen={(projectId, itemId) => {
              setSelectedId(itemId);
              go({ project: projectId, item: itemId });
            }}
          />
        </Page>
      )}
      {view === "settings" && workspaces.data && (
        <Page>
          <Settings
            key={`${workspaceId}:${url.project}`}
            workspaces={workspaces.data}
            workspaceId={workspaceId}
            project={project.data ?? null}
            update={update}
            onWorkspace={selectWorkspace}
            onProject={(id) => go({ project: id, item: null, view: "board" })}
            newProject={newProject}
            onNewProject={newProjectFocused}
            onProjectDeleted={(folders) => {
              setKept(folders);
              go({ project: null, item: null }, { replace: true });
            }}
            onWorkspaceDeleted={setKept}
            kept={kept}
            tab={url.tab}
            onTab={(tab) => go({ tab }, { replace: true })}
          />
        </Page>
      )}
    </ErrorBoundary>
  );
  const rail = (
    <Rail
      ids={tray.ids.filter((id) => id !== url.item)}
      onOpen={(id, projectId) => {
        setSelectedId(id);
        go({ project: projectId, item: id, view: view === "settings" || view === "workspace" ? "board" : view, artifact: null, frame: null });
      }}
      onRemove={tray.remove}
    />
  );

  return (
    <IndexRoot appearance={theme.appearance} className={styles.root}>
      <CommitIndex.Provider value={commitIndex.data?.items ?? NO_COMMITS}>
        {immersive ? (
          <div className={styles.immersive}>
            {content}
            {drawer}
          </div>
        ) : (
          <IndexScreen view={view === "board" ? boardView : "List"}>
            <Navigation
              home={home || together}
              solo={solo}
              personal={personal}
              workspaces={personal ? (workspaces.data ?? []) : userWorkspaces}
              workspaceId={workspaceId}
              project={project.data ?? null}
              projects={projectList}
              boards={boards}
              view={view}
              settingsTab={url.tab}
              architecture={!home && archTab}
              artifacts={!home && artifactsTab}
              pins={pins}
              waiting={questionsWaiting(overview.data)}
              onOpenPin={openPin}
              onPin={pin}
              issues={issues.data?.open ?? 0}
              asked={messages.data?.messages.filter((m) => m.question?.to === "user" && !m.question.resolved).length ?? 0}
              homeScope={homeScope}
              onHomeScope={(id) => {
                setHomeScope(id);
                if (!home && (id === null || !together)) goHome();
              }}
              onHome={() => {
                setHomeScope(null);
                goHome();
              }}
              onWorkspace={selectWorkspace}
              onProject={selectProject}
              onView={(v) => go({ view: v })}
              onSettings={(tab) => go({ view: "settings", tab, item: null })}
              onPalette={() => setPalette(true)}
              update={update}
              milestones={milestones}
              milestone={milestone}
              onMilestone={(value) => setMilestoneFilter({ project: url.project, value })}
              mobile={mobileNav}
              onMobile={setMobileNav}
            />
            <IndexContent inert={mobileNav}>
              {content}
              {rail}
            </IndexContent>
            {drawer}
          </IndexScreen>
        )}
        {immersive && rail}
        {immersive && <UpdateNotice update={update} floating />}
      </CommitIndex.Provider>
      {palette && (
        <CommandPalette
          commands={commands}
          workspaceId={workspaceId}
          projects={projectList}
          statusLabel={statusLabel}
          projectId={url.project}
          onOpenItem={openFound}
          onClose={() => setPalette(false)}
        />
      )}
      {(!drawer || drawerLeaving) && <NoticeBar openId={url.item} onOpen={(id) => go({ item: id })} />}
    </IndexRoot>
  );
}
