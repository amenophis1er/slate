import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import { ApiError, type ItemDetail, type ItemPatch, type Project, type Ref, api } from "../api";
import { keys, useItem, useItemCommits, useMoveItem, useProject, useUpdateItem } from "../queries";
import { stamp } from "../time";
import { CommitList } from "./CommitList";
import { ConfirmDelete } from "./ConfirmDelete";
import styles from "./Drawer.module.css";
import { FileViewer } from "./FileViewer";
import { InlineSelect } from "./InlineSelect";
import { type LinkSection, LinkList } from "./LinkList";
import { MarkdownField } from "./MarkdownField";
import { PRIORITY_NAMES, PriorityGlyph } from "./PriorityGlyph";
import { RefList } from "./RefList";
import { TagsField } from "./TagsField";
import { TitleField } from "./TitleField";

interface Props {
  itemId: string;
  workspaceId: string;
  projects: Project[];
  blockerRequest: number;
  /** Playing the exit animation; the drawer no longer takes input. */
  leaving?: boolean;
  onOpen: (id: string) => void;
  onClose: () => void;
}

export function Drawer({ itemId, workspaceId, projects, blockerRequest, leaving = false, onOpen, onClose }: Props) {
  const item = useItem(itemId);
  const className = `${styles.drawer} ${leaving ? styles.leaving : ""}`;
  if (leaving && !item.data) return null;
  if (item.error) {
    return (
      <aside className={className} aria-label="Item">
        <div className={styles.body}>
          <div className={styles.top}>
            <p className="caption">{item.error instanceof ApiError && item.error.status === 404 ? "This item no longer exists." : item.error.message}</p>
            <button type="button" className="btn btn-ghost" aria-label="Close" onClick={onClose}>
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </aside>
    );
  }
  if (!item.data) return null;
  return (
    <DrawerBody
      key={item.data.id}
      item={item.data}
      workspaceId={workspaceId}
      projects={projects}
      blockerRequest={blockerRequest}
      className={className}
      leaving={leaving}
      onOpen={onOpen}
      onClose={onClose}
    />
  );
}

function DrawerBody({
  item,
  workspaceId,
  projects,
  blockerRequest,
  className,
  leaving,
  onOpen,
  onClose,
}: Omit<Props, "itemId"> & { item: ItemDetail; className: string }) {
  const qc = useQueryClient();
  const project = useProject(item.projectId).data;
  const commits = useItemCommits(item.id).data;
  const update = useUpdateItem();
  const move = useMoveItem();
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Ref | null>(null);
  const [generation, setGeneration] = useState(0);

  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.code === "conflict") setConflict(true);
    else setError(err instanceof Error ? err.message : String(err));
  };
  const save = (patch: ItemPatch, baseRevision = item.revision) =>
    update.mutate({ id: item.id, projectId: item.projectId, ...patch, expectedRevision: baseRevision }, { onError: fail, onSuccess: () => setError(null) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: keys.item(item.id) });
    void qc.invalidateQueries({ queryKey: keys.board(item.projectId) });
  };
  const reload = async () => {
    await qc.refetchQueries({ queryKey: keys.item(item.id) });
    setConflict(false);
    setError(null);
    setGeneration((g) => g + 1);
  };

  const statuses = project?.statuses ?? [];
  const milestones = project?.milestones ?? [];
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? "";
  const statusLabel = (key: string, projectId: string) =>
    (projectId === item.projectId ? statuses.find((s) => s.key === key)?.label : undefined) ?? key.replace(/_/g, " ");

  const addLink = async (section: LinkSection, other: { id: string }) => {
    if (section === "blockedBy") await api.link(other.id, item.id, "blocks");
    else await api.link(item.id, other.id, section);
    refresh();
  };
  const removeLink = (section: LinkSection, other: { id: string }) => {
    const done = section === "blockedBy" ? api.unlink(other.id, item.id, "blocks") : api.unlink(item.id, other.id, section);
    done.then(refresh, fail);
  };

  return (
    <aside className={className} aria-label="Item" aria-hidden={leaving || undefined}>
      {conflict && (
        <div className={styles.bar} role="alert">
          Changed elsewhere. Reload to see the latest.
          <button type="button" className={styles.barButton} onClick={() => void reload()}>
            Reload
          </button>
        </div>
      )}
      {error && !conflict && (
        <div className={styles.bar} role="alert">
          {error}
          <button type="button" className={styles.barButton} onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}
      <div className={styles.body} key={generation}>
        <div className={styles.top}>
          <TitleField value={item.title} revision={item.revision} onSave={(title, base) => save({ title }, base)} />
          <button type="button" className="btn btn-ghost" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div className={styles.statusRow}>
          <InlineSelect
            label="Status"
            value={item.status}
            options={statuses.map((s) => ({ value: s.key, label: s.label }))}
            onChange={(status) =>
              move.mutate({ id: item.id, projectId: item.projectId, status, expectedRevision: item.revision }, { onError: fail })
            }
          />
          <InlineSelect<string | null>
            label="Milestone"
            value={item.milestone}
            options={[
              ...milestones.map((m) => ({ value: m, label: m, content: <span className="mono">{m}</span> })),
              { value: null, label: "No milestone", content: <span className="mono">No milestone</span> },
            ]}
            onChange={(milestone) => save({ milestone })}
            onCreate={(milestone) => save({ milestone })}
            createPlaceholder="Milestone"
          />
          <InlineSelect
            label="Priority"
            value={item.priority}
            options={[3, 2, 1, 0].map((p) => ({
              value: p,
              label: PRIORITY_NAMES[p]!,
              content: (
                <>
                  <PriorityGlyph priority={p} />
                  {PRIORITY_NAMES[p]}
                </>
              ),
            }))}
            onChange={(priority) => save({ priority })}
          />
        </div>

        <TagsField tags={item.tags} onChange={(tags) => save({ tags })} />
        <MarkdownField value={item.details ?? ""} revision={item.revision} onSave={(details, base) => save({ details: details || null }, base)} />
        <RefList
          refs={item.refs}
          projectId={item.projectId}
          onOpenFile={setViewing}
          onAdd={async (ref) => {
            await api.addRef(item.id, ref);
            refresh();
          }}
          onRemove={(ref) => api.removeRef(item.id, ref.id).then(refresh, fail)}
        />
        <CommitList
          commits={commits}
          projectId={item.projectId}
          hasCommitRefs={item.refs.some((r) => r.type === "commit")}
          onAttach={(c) => api.addRef(item.id, { type: "commit", target: c.sha }).then(refresh, fail)}
        />
        <LinkList
          item={item}
          workspaceId={workspaceId}
          statusLabel={statusLabel}
          projectName={projectName}
          blockerRequest={blockerRequest}
          onOpen={onOpen}
          onAdd={addLink}
          onRemove={removeLink}
        />
      </div>

      <footer className={styles.footer}>
        <span className={`mono-sm ${styles.id}`}>{item.id}</span>
        <span className="mono-sm">
          created {stamp(item.createdAt, false)} · updated {stamp(item.updatedAt, true)}
        </span>
        <span className={styles.grow} />
        <ConfirmDelete
          label="Delete item"
          onConfirm={() =>
            api.deleteItem(item.id).then(() => {
              onClose();
              qc.removeQueries({ queryKey: keys.item(item.id) });
              void qc.invalidateQueries({ queryKey: keys.board(item.projectId) });
            }, fail)
          }
        />
      </footer>
      {viewing && <FileViewer itemId={item.id} fileRef={viewing} onClose={() => setViewing(null)} />}
    </aside>
  );
}
