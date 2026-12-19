import { CircleDot, Clock3 } from "lucide-react";
import type { Board, Project, StatusKind } from "../api";
import { BoardHeader, GroupedList, ItemRow, KanbanLane } from "../vendor/strata";
import styles from "./WorkspaceView.module.css";

interface Props {
  projects: Project[];
  boards: Map<string, Board>;
  selectedId: string | null;
  onOpen: (projectId: string, itemId: string) => void;
}

/** The two kinds the view gathers, as the board's lanes: their stage number picks the lane's colour. */
const LANES: {
  kind: StatusKind;
  label: string;
  stage: number;
  Icon: typeof CircleDot;
}[] = [
  { kind: "active", label: "In motion", stage: 2, Icon: CircleDot },
  { kind: "review", label: "To test", stage: 3, Icon: Clock3 },
];

/** Everything active or in review across the workspace's projects, in the board's list look: a lane per kind. */
export function WorkspaceView({ projects, boards, selectedId, onOpen }: Props) {
  const rows = projects
    .filter((p) => !p.archived)
    .flatMap((project) =>
      (boards.get(project.id)?.columns ?? [])
        .filter((c) => c.kind === "active" || c.kind === "review")
        .flatMap((column) => column.items.map((item) => ({ project, column, item }))),
    );
  const projectCount = new Set(rows.map((r) => r.project.id)).size;
  // A blocker is named by its key, which only its own board knows.
  const keyOf = new Map([...boards.values()].flatMap((b) => b.columns.flatMap((c) => c.items.map((i) => [i.id, i.key] as const))));
  return (
    <section className={styles.view}>
      <BoardHeader title="Workspace" count={rows.length}>
        <span className={styles.across}>
          in motion and to test, across {projectCount} {projectCount === 1 ? "project" : "projects"}
        </span>
      </BoardHeader>
      <GroupedList>
        {rows.length === 0 ? (
          <p className={styles.empty}>Nothing active in this workspace.</p>
        ) : (
          LANES.map(({ kind, label, stage, Icon }) => {
            const lane = rows.filter((r) => r.column.kind === kind);
            return (
              <KanbanLane key={kind} stage={stage} label={label} count={lane.length} icon={<Icon />}>
                {lane.map(({ project, column, item }) => {
                  const blocker = item.blockedBy[0];
                  return (
                    <ItemRow
                      key={item.id}
                      data-item-id={item.id}
                      title={`${item.title} · ${project.name} · ${column.label}`}
                      selected={item.id === selectedId}
                      item={{
                        id: item.key ?? item.id.slice(0, 6),
                        title: item.title,
                        tag: project.name,
                        ...(item.milestone ? { milestone: item.milestone } : {}),
                        high: item.priority === 3,
                        ...(blocker ? { waitingOn: keyOf.get(blocker.id) ?? "a blocker" } : {}),
                      }}
                      {...(blocker ? { blockerTitle: blocker.title } : {})}
                      verbose
                      onClick={() => onOpen(project.id, item.id)}
                    />
                  );
                })}
              </KanbanLane>
            );
          })
        )}
      </GroupedList>
    </section>
  );
}
