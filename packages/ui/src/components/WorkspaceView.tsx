import type { Board, Project } from "../api";
import styles from "./Roadmap.module.css";
import { RoadmapRow } from "./RoadmapRow";

interface Props {
  projects: Project[];
  boards: Map<string, Board>;
  selectedId: string | null;
  onOpen: (projectId: string, itemId: string) => void;
}

/** Everything active or in review across the workspace's projects. */
export function WorkspaceView({ projects, boards, selectedId, onOpen }: Props) {
  const rows = projects
    .filter((p) => !p.archived)
    .flatMap((project) =>
      (boards.get(project.id)?.columns ?? [])
        .filter((c) => c.kind === "active" || c.kind === "review")
        .flatMap((column) => column.items.map((item) => ({ project, column, item }))),
    );
  const projectCount = new Set(rows.map((r) => r.project.id)).size;
  return (
    <div className={styles.roadmap}>
      <section>
        <h3 className={styles.heading}>
          <span>In motion and to test</span>
          <span className={`mono ${styles.progress}`}>
            {rows.length} across {projectCount} {projectCount === 1 ? "project" : "projects"}
          </span>
        </h3>
        {rows.length === 0 && <p className="caption">Nothing active in this workspace.</p>}
        <div className={styles.rows}>
          {rows.map(({ project, column, item }) => (
            <RoadmapRow
              key={item.id}
              item={item}
              project={project.name}
              status={column.label}
              kind={column.kind}
              selected={item.id === selectedId}
              onOpen={() => onOpen(project.id, item.id)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
