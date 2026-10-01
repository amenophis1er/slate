import { useEffect, useState } from "react";
import { ApiError, type Board as BoardData, type Item } from "../api";
import { useKeys } from "../keys";
import { useLiveEvents } from "../live";
import { useBoard, useBoards, useProject, useProjects, useWorkspaces } from "../queries";
import { load, save } from "../storage";
import { useUrlState } from "../url";
import styles from "./App.module.css";
import { Board } from "./Board";
import { Drawer } from "./Drawer";
import { Header } from "./Header";
import { Roadmap } from "./Roadmap";
import { Settings } from "./Settings";
import { Sidebar } from "./Sidebar";
import { WorkspaceView } from "./WorkspaceView";

export function App() {
  const [url, go] = useUrlState();
  const workspaces = useWorkspaces();
  const project = useProject(url.project);
  const [storedWorkspace, setStoredWorkspace] = useState(() => load("workspace"));
  const [selectedId, setSelectedId] = useState<string | null>(url.item);
  const [blockerRequest, setBlockerRequest] = useState(0);

  const known = (id: string | null) => (id && workspaces.data?.some((w) => w.id === id) ? id : null);
  const workspaceId = project.data?.workspaceId ?? known(storedWorkspace) ?? workspaces.data?.[0]?.id ?? null;
  const projects = useProjects(workspaceId);
  const projectList = projects.data ?? [];
  const boardQueries = useBoards(projectList.map((p) => p.id));
  const boards = new Map<string, BoardData>();
  for (const q of boardQueries) if (q.data) boards.set(q.data.project.id, q.data);
  const board = useBoard(url.project);
  useLiveEvents(workspaceId);

  useEffect(() => {
    if (project.data && project.data.workspaceId !== storedWorkspace) {
      setStoredWorkspace(project.data.workspaceId);
      save("workspace", project.data.workspaceId);
    }
  }, [project.data, storedWorkspace]);

  useEffect(() => {
    if (project.error instanceof ApiError && project.error.status === 404) go({ project: null, item: null }, { replace: true });
  }, [project.error, go]);

  useEffect(() => {
    if (url.project || !projects.data) return;
    const first = projects.data.find((p) => !p.archived);
    if (first) go({ project: first.id }, { replace: true });
  }, [url.project, projects.data, go]);

  useEffect(() => {
    if (url.item) setSelectedId(url.item);
  }, [url.item]);

  useKeys((e) => {
    if (e.key !== "Escape") return false;
    if (url.item) go({ item: null });
    else if (selectedId) setSelectedId(null);
    else return false;
  });

  const selectWorkspace = (id: string) => {
    setStoredWorkspace(id);
    save("workspace", id);
    if (id !== workspaceId) go({ project: null, item: null, view: url.view === "settings" ? "settings" : url.view });
  };
  const openItem = (id: string, options?: { blocker?: boolean }) => {
    setSelectedId(id);
    if (options?.blocker) setBlockerRequest((n) => n + 1);
    go({ item: url.item === id && !options?.blocker ? null : id });
  };
  const openFound = (item: Item) => {
    setSelectedId(item.id);
    go({ project: item.projectId, item: item.id, view: url.view === "settings" ? "board" : url.view });
  };

  const noWorkspaces = workspaces.data?.length === 0;
  const view = noWorkspaces ? "settings" : url.view;

  return (
    <div className={styles.app}>
      <Header
        workspaces={workspaces.data ?? []}
        workspaceId={workspaceId}
        project={project.data ?? null}
        projects={projectList}
        view={view}
        onView={(v) => go({ view: v })}
        onWorkspace={selectWorkspace}
        onOpenItem={openFound}
      />
      <Sidebar
        projects={projectList}
        boards={boards}
        currentId={url.project}
        onSelect={(id) => go({ project: id, item: null, view: view === "settings" || view === "workspace" ? "board" : view })}
      />
      <main className={styles.main}>
        <div className={styles.view}>
          {view === "board" && board.data && <Board board={board.data} selectedId={selectedId} onSelect={setSelectedId} onOpen={openItem} />}
          {view === "board" && !url.project && projects.data?.length === 0 && (
            <p className="caption">No projects in this workspace. Scan it for repositories in settings.</p>
          )}
          {view === "roadmap" && board.data && <Roadmap board={board.data} selectedId={url.item} onOpen={(id) => openItem(id)} />}
          {view === "workspace" && (
            <WorkspaceView
              projects={projectList}
              boards={boards}
              selectedId={url.item}
              onOpen={(projectId, itemId) => {
                setSelectedId(itemId);
                go({ project: projectId, item: itemId });
              }}
            />
          )}
          {view === "settings" && workspaces.data && (
            <Settings
              key={`${workspaceId}:${url.project}`}
              workspaces={workspaces.data}
              workspaceId={workspaceId}
              project={project.data ?? null}
              onWorkspace={selectWorkspace}
            />
          )}
        </div>
        {url.item && workspaceId && view !== "settings" && (
          <Drawer
            itemId={url.item}
            workspaceId={workspaceId}
            projects={projectList}
            blockerRequest={blockerRequest}
            onOpen={(id) => openItem(id)}
            onClose={() => go({ item: null })}
          />
        )}
      </main>
    </div>
  );
}
