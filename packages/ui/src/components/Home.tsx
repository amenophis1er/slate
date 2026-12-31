import {
  ArrowUpDown,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  Clock3,
  Code2,
  Columns3,
  FileText,
  Globe,
  LockKeyhole,
  MessageCircleQuestion,
  type LucideIcon,
  Palette,
  PenTool,
  Sheet,
} from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import type { ArtifactKind, Overview } from "../api";
import {
  HOME_ORDERS,
  HOME_TABS,
  type HomeOrder,
  type HomeTab,
  type ProjectLine,
  directory,
  directoryLine,
  findsProject,
  inTab,
  nextLine,
  order,
  since,
  userWorkspaces,
} from "../home";
import { useArtifacts } from "../queries";
import { Button, DirectoryHeader, PageSurface } from "../vendor/strata";
import { PinButton } from "./Pins";
import { Waiting } from "./Waiting";
import styles from "./Home.module.css";

interface Props {
  overview: Overview;
  /** Opens the personal space (made on the way if need be), or one of its artifacts. */
  onPersonal: (projectId: string, artifact?: string) => void;
  /** Opens a project's overview. */
  onProject: (id: string) => void;
  onWorkspace: (id: string) => void;
  /** Opens a project's board; each line gets a board button when given. */
  onBoard?: (id: string) => void;
  /** Opens an item a question waits on. */
  onItem: (projectId: string, itemId: string) => void;
  /** Opens a project's own messages. */
  onMessages: (projectId: string) => void;
  /** Pins a project to the sidebar, or unpins it. */
  onPin: (id: string, pinned: boolean) => void;
  /** A workspace id to list only its projects; null or undefined lists every project. */
  scope?: string | null;
}

/**
 * Home, the Index directory: every project (or one workspace's) as a line with its progress, what it waits on you
 * for and its next item; tabs narrow it to what needs you, what is in motion or what is complete. The personal
 * space follows on the all-projects page.
 */
export function Home({ overview, onPersonal, onProject, onWorkspace, onItem, onMessages, onBoard, onPin, scope = null }: Props) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<HomeTab>("All");
  const [sort, setSort] = useState<HomeOrder>("Recent activity");
  const workspaces = userWorkspaces(overview);
  const dir = directory(workspaces, scope);
  const global = !scope || !workspaces.some((w) => w.id === scope);
  const space = overview.workspaces.find((w) => w.personal)?.projects[0] ?? null;
  const visible = dir.lines
    .filter(inTab[tab])
    .filter((l) => findsProject(l, query))
    .sort(order[sort]);
  const filtered = query.trim() !== "" || tab !== "All";

  return (
    <PageSurface kind="directory">
      <DirectoryHeader title={global ? "All projects" : dir.workspaces[0]!.name} summary={directoryLine(dir)} query={query} filter={setQuery} />
      <Waiting workspaceId={global ? undefined : dir.workspaces[0]!.id} onItem={onItem} onMessages={onMessages} />
      <div className="st-dir-tools">
        <div className="st-view-switch" role="group" aria-label="Project filters">
          {HOME_TABS.map((name) => (
            <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)}>
              {name}
              <code>{dir.lines.filter(inTab[name]).length}</code>
            </button>
          ))}
        </div>
        <label>
          <ArrowUpDown aria-hidden="true" />
          <select aria-label="Sort projects" value={sort} onChange={(e) => setSort(e.target.value as HomeOrder)}>
            {HOME_ORDERS.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      </div>
      {visible.length > 0 && (
        <div className={`st-dir-columns ${styles.columns}`} aria-hidden="true">
          <span>Project</span>
          <span>Progress</span>
          <span>Needs you</span>
          <span>Updated</span>
          <span />
        </div>
      )}
      <div role="region" aria-label="Projects">
        {visible.map((l) => (
          <ProjectLineRow
            key={l.project.id}
            line={l}
            global={global}
            onOpen={() => onProject(l.project.id)}
            onPin={(pinned) => onPin(l.project.id, pinned)}
            onBoard={onBoard && (() => onBoard(l.project.id))}
          />
        ))}
      </div>
      {visible.length === 0 && dir.lines.length > 0 && (
        <div className="st-no-results">
          No matching projects
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setTab("All");
            }}
          >
            Clear filters
          </button>
        </div>
      )}
      {dir.lines.length === 0 && dir.bare.length === 0 && <p className={styles.note}>No projects yet. Add a workspace in settings, then scan it or create a project.</p>}
      {dir.bare.map((w) => (
        <p key={w.id} className={styles.note}>
          <button type="button" className={styles.link} onClick={() => onWorkspace(w.id)}>
            {w.name}
          </button>{" "}
          has no projects. Scan it or create one in settings.
        </p>
      ))}
      {dir.archived > 0 && <p className={styles.note}>{dir.archived === 1 ? "1 archived project" : `${dir.archived} archived projects`} not shown.</p>}
      {global && !filtered && <PersonalSpace projectId={space?.id ?? null} onOpen={onPersonal} />}
    </PageSurface>
  );
}

/** The workspace name adds something only when the project's name doesn't already carry it ("web" in acme, not "acme-site" in acme). */
const differs = (l: ProjectLine) => !l.project.name.toLowerCase().includes(l.workspace.name.toLowerCase());

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function ProjectLineRow({ line, global, onOpen, onPin, onBoard }: { line: ProjectLine; global: boolean; onOpen: () => void; onPin: (pinned: boolean) => void; onBoard?: (() => void) | undefined }) {
  const { project, inMotion, toTest, questions, blocked, done, total } = line;
  return (
    <div className={`st-project-line ${styles.columns}`}>
      <button type="button" className="st-project-open" data-project-id={project.id} title={project.noRepository ? "No repository" : project.path} onClick={onOpen}>
        <div className="st-dir-title">
          <div>
            <strong>{project.name}</strong>
            {project.key && <code>{project.key}</code>}
            {global && differs(line) && <small>{line.workspace.name}</small>}
          </div>
          <span>{nextLine(line)}</span>
        </div>
        <div className="st-dir-progress">
          <div>
            <code>
              {done}/{total}
            </code>
            {inMotion > 0 && (
              <small>
                <CircleDot aria-hidden="true" />
                {inMotion} in motion
              </small>
            )}
          </div>
          <i>
            <b style={{ width: `${(100 * done) / (total || 1)}%` }} />
          </i>
        </div>
        <div className="st-attention">
          {toTest > 0 && (
            <span>
              <Clock3 aria-hidden="true" />
              {toTest} to check
            </span>
          )}
          {questions > 0 && (
            <span>
              <MessageCircleQuestion aria-hidden="true" />
              {questions} {questions === 1 ? "question" : "questions"}
            </span>
          )}
          {blocked > 0 && (
            <span className="st-blocker">
              <LockKeyhole aria-hidden="true" />
              {blocked} blocked
            </span>
          )}
          {toTest === 0 && questions === 0 && blocked === 0 && (
            <span>
              <CheckCircle2 aria-hidden="true" />
              Clear
            </span>
          )}
        </div>
        <small className="st-activity" title={new Date(project.lastActivity).toLocaleString()}>
          {capital(since(project.lastActivity))}
        </small>
      </button>
      <div className={styles.quick}>
        <PinButton name={project.name} pinned={project.pinned !== null} onPin={onPin} className={styles.pin} />
        {onBoard && (
          <button type="button" className="st-quick-board" aria-label={`Open ${project.name} board`} title="Open board" onClick={onBoard}>
            <Columns3 aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

const KIND_ICON: Record<ArtifactKind, LucideIcon> = {
  markdown: FileText,
  sheet: Sheet,
  html: Code2,
  canvas: PenTool,
  design: Palette,
  site: Globe,
};

/** The personal space: its latest artifacts, or a way to start it. */
function PersonalSpace({ projectId, onOpen }: { projectId: string | null; onOpen: (projectId: string, artifact?: string) => void }) {
  const artifacts = useArtifacts(projectId).data ?? [];
  const [busy, setBusy] = useState(false);
  const open = (artifact?: string) => {
    if (projectId) return onOpen(projectId, artifact);
    setBusy(true);
    void api.openPersonal().then(
      ({ project }) => onOpen(project.id),
      () => setBusy(false),
    );
  };
  return (
    <div className={`st-your-space ${styles.space}`} role="region" aria-labelledby="space-h">
      <div className={styles.spaceTop}>
        <div>
          <h3 id="space-h">Your space</h3>
          <p>Documents, sheets, drawings and pages that belong to no repository</p>
        </div>
        <Button tone="outline" disabled={busy} onClick={() => open()}>
          {projectId ? "Open" : "Start your space"}
        </Button>
      </div>
      {artifacts.length > 0 && (
        <div className={styles.spaceList}>
          {artifacts.slice(0, 6).map((a) => {
            const Icon = KIND_ICON[a.kind] ?? FileText;
            return (
              <button
                key={a.id}
                type="button"
                title={a.key ? `${a.key} · updated ${since(a.updatedAt)}` : `Updated ${since(a.updatedAt)}`}
                onClick={() => open(a.key ?? a.id)}
              >
                <Icon aria-hidden="true" />
                <span className={styles.spaceName}>{a.title}</span>
                <ChevronRight aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
