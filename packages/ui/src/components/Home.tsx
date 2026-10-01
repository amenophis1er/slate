import type { Overview } from "../api";
import { type ProjectLine, summarize, summaryLine } from "../home";
import styles from "./Home.module.css";

interface Props {
  overview: Overview;
  onProject: (id: string) => void;
  onWorkspace: (id: string) => void;
}

export const homeSectionId = (workspaceId: string) => `home-${workspaceId}`;

/** Every workspace and its projects at a glance; a row opens the board, a heading the Workspace view. */
export function Home({ overview, onProject, onWorkspace }: Props) {
  return (
    <div className={styles.home}>
      {overview.workspaces.map((workspace) => {
        const s = summarize(workspace);
        return (
          <section key={workspace.id} id={homeSectionId(workspace.id)} className={styles.section} aria-label={workspace.name}>
            <header className={styles.head}>
              <h2 className={styles.heading}>
                <button type="button" className={styles.name} title="Open the Workspace view" onClick={() => onWorkspace(workspace.id)}>
                  {workspace.name}
                </button>
              </h2>
              <span className={`mono ${styles.path}`} title={workspace.rootPath}>
                {workspace.rootPath}
              </span>
              <span className={`mono ${styles.summary}`}>{summaryLine(s)}</span>
            </header>
            {s.lines.length > 0 && (
              <div className={styles.rows}>
                <div className={styles.columns} aria-hidden>
                  <span className="label">Project</span>
                  <span className={`label ${styles.colNext}`}>Next</span>
                  <span className={`label ${styles.num}`}>In motion</span>
                  <span className={`label ${styles.num} ${styles.colTest}`}>To test</span>
                  <span className={`label ${styles.num}`}>Blocked</span>
                  <span className={`label ${styles.num}`}>Done</span>
                </div>
                {s.lines.map((line) => (
                  <Row key={line.project.id} line={line} onOpen={() => onProject(line.project.id)} />
                ))}
              </div>
            )}
            {workspace.projects.length === 0 && <p className="caption">No projects. Scan in settings.</p>}
            {s.archived > 0 && <p className={`mono ${styles.note}`}>{s.archived} archived</p>}
          </section>
        );
      })}
    </div>
  );
}

function Row({ line, onOpen }: { line: ProjectLine; onOpen: () => void }) {
  const { project, inMotion, toTest, blocked, done, total } = line;
  const pct = total === 0 ? 0 : (done / total) * 100;
  return (
    <button type="button" className={styles.row} data-project-id={project.id} title={project.path} onClick={onOpen}>
      <span className={styles.project}>
        <span className={styles.projectName}>{project.name}</span>
        {project.description && <span className={styles.description}>{project.description}</span>}
      </span>
      <span className={styles.next} title={project.next ? `Next: ${project.next.title}` : undefined}>
        {project.next?.title}
      </span>
      <span className={`mono ${styles.num} ${inMotion === 0 ? styles.zero : ""}`} aria-label={`${inMotion} in motion`}>
        {inMotion}
      </span>
      <span className={`mono ${styles.num} ${styles.colTest} ${toTest === 0 ? styles.zero : ""}`} aria-label={`${toTest} to test`}>
        {toTest}
      </span>
      <span className={`mono ${styles.num} ${blocked > 0 ? styles.warn : styles.zero}`} aria-label={`${blocked} blocked`}>
        {blocked}
      </span>
      <span className={styles.done} aria-label={`${done} of ${total} done`}>
        <span className={`mono ${styles.ratio}`}>
          {done}/{total}
        </span>
        <span className={styles.track} aria-hidden>
          <span className={styles.fill} style={{ width: `${pct}%` }} />
        </span>
      </span>
    </button>
  );
}
