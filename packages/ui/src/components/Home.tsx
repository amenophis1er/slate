import { ChevronRight } from "lucide-react";
import type { Overview } from "../api";
import { byRecent, needsYou, needsYouLine, type ProjectLine, since, summarize } from "../home";
import styles from "./Home.module.css";
import { KindDot, ProgressBar } from "./Progress";

interface Props {
  overview: Overview;
  onProject: (id: string) => void;
  onWorkspace: (id: string) => void;
}

/**
 * What needs you across every project, then one grid with a card per project, busiest first. A card
 * names its workspace when that differs from the project's name; projects with no items fold into a line.
 */
export function Home({ overview, onProject, onWorkspace }: Props) {
  const waiting = needsYou(overview);
  const summaries = overview.workspaces.map(summarize);
  const lines = summaries.flatMap((s) => s.lines).sort(byRecent);
  const empty = summaries.flatMap((s) => s.empty);
  const archived = summaries.reduce((n, s) => n + s.archived, 0);
  const bare = summaries.filter((s) => s.workspace.projects.length === 0);

  return (
    <div className={styles.home}>
      <section className={styles.needs} aria-labelledby="needs-h">
        <h2 id="needs-h" className={styles.title}>
          Needs you
        </h2>
        <p className={styles.lede}>{needsYouLine(waiting)}</p>
        {waiting.length > 0 && (
          <ul className={styles.waiting}>
            {waiting.map((l) => (
              <li key={l.project.id}>
                <button type="button" className={styles.waitRow} data-needs-project={l.project.id} onClick={() => onProject(l.project.id)}>
                  <span className={styles.waitName}>
                    {l.project.name}
                    {differs(l) && <span className={styles.workspace}>{l.workspace.name}</span>}
                  </span>
                  <span className={styles.waitCounts}>
                    {l.toTest > 0 && <Count kind="review" n={l.toTest} words="to check" />}
                    {l.blocked > 0 && <Count kind="blocked" n={l.blocked} words="blocked" />}
                  </span>
                  <ChevronRight size={16} strokeWidth={2} className={styles.chevron} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles.projects} aria-labelledby="projects-h">
        <h2 id="projects-h" className={styles.title}>
          Projects
        </h2>
        {lines.length > 0 && (
          <div className={styles.grid}>
            {lines.map((l) => (
              <ProjectCard key={l.project.id} line={l} onOpen={() => onProject(l.project.id)} />
            ))}
          </div>
        )}
        <div className={styles.leftovers}>
          <EmptyLine lines={empty} onProject={onProject} />
          {bare.map((s) => (
            <p key={s.workspace.id} className={styles.note}>
              <button type="button" className={styles.link} onClick={() => onWorkspace(s.workspace.id)}>
                {s.workspace.name}
              </button>{" "}
              has no projects. Scan it in settings.
            </p>
          ))}
          {archived > 0 && <p className={styles.note}>{archived === 1 ? "1 archived project" : `${archived} archived projects`} not shown.</p>}
        </div>
      </section>
    </div>
  );
}

/** The workspace name adds something only when the project's name doesn't already carry it ("web" in vonzio, not "buddi-site" in buddi). */
const differs = (l: ProjectLine) => !l.project.name.toLowerCase().includes(l.workspace.name.toLowerCase());

function Count({ kind, n, words }: { kind: "active" | "review" | "blocked"; n: number; words: string }) {
  return (
    <span className={`${styles.count} ${kind === "blocked" ? styles.blocked : ""}`}>
      {kind === "blocked" ? <span className={styles.blockedDot} aria-hidden="true" /> : <KindDot kind={kind} />}
      <strong>{n}</strong> {words}
    </span>
  );
}

function ProjectCard({ line, onOpen }: { line: ProjectLine; onOpen: () => void }) {
  const { project, inMotion, toTest, blocked, done, total } = line;
  const finished = done === total;
  return (
    <button type="button" className={styles.card} data-project-id={project.id} title={project.path} onClick={onOpen}>
      <span className={styles.cardHead}>
        <span className={styles.cardName}>{project.name}</span>
        {differs(line) && <span className={styles.workspace}>{line.workspace.name}</span>}
      </span>
      {project.description && <span className={styles.description}>{project.description}</span>}
      <span className={styles.progress}>
        <ProgressBar counts={project.counts} total={total} />
        <span className={styles.ratio}>
          {finished ? `All ${total} done` : `${done} of ${total} done`}
          <span title={new Date(project.lastActivity).toLocaleString()}> · updated {since(project.lastActivity)}</span>
        </span>
      </span>
      {(inMotion > 0 || toTest > 0 || blocked > 0) && (
        <span className={styles.counts}>
          {inMotion > 0 && <Count kind="active" n={inMotion} words="doing now" />}
          {toTest > 0 && <Count kind="review" n={toTest} words="to check" />}
          {blocked > 0 && <Count kind="blocked" n={blocked} words="blocked" />}
        </span>
      )}
      {project.next && (
        <span className={styles.next} title={`Next: ${project.next.title}`}>
          <span className={styles.nextLabel}>Next</span> {project.next.title}
        </span>
      )}
    </button>
  );
}

function EmptyLine({ lines, onProject }: { lines: ProjectLine[]; onProject: (id: string) => void }) {
  if (lines.length === 0) return null;
  return (
    <p className={styles.empty}>
      <span>{lines.length === 1 ? "1 project" : `${lines.length} projects`} with no items yet:</span>{" "}
      {lines.map((l, i) => (
        <span key={l.project.id}>
          <button type="button" className={styles.link} data-project-id={l.project.id} title={l.project.path} onClick={() => onProject(l.project.id)}>
            {l.project.name}
          </button>
          {differs(l) && <span className={styles.workspace}> ({l.workspace.name})</span>}
          {i < lines.length - 1 ? ", " : ""}
        </span>
      ))}
    </p>
  );
}
