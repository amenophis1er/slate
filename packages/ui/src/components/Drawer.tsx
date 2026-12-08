import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Flag, Minus, RotateCcw, Undo2, X } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";
import { type ItemLayout, useDrawerWidth } from "../itemLayout";
import { ApiError, type ItemDetail, type ItemPatch, type Project, type Ref, type RefType, type Status, type StatusKind, api } from "../api";
import { keys, useItem, useItemCommits, useMoveItem, useProject, useUpdateItem } from "../queries";
import { stamp } from "../time";
import { CommitList } from "./CommitList";
import { ComponentList } from "./ComponentList";
import { ConfirmDelete } from "./ConfirmDelete";
import styles from "./Drawer.module.css";
import { DrawerResizer } from "./DrawerResizer";
import { FileViewer } from "./FileViewer";
import { InlineSelect } from "./InlineSelect";
import { type LinkSection, LinkList } from "./LinkList";
import { MarkdownField } from "./MarkdownField";
import { PRIORITY_NAMES, PriorityGlyph } from "./PriorityGlyph";
import { ItemKey } from "./ItemKey";
import { ItemLayoutPicker } from "./ItemLayoutPicker";
import { KindDot } from "./Progress";
import { RefList } from "./RefList";
import { TagsField } from "./TagsField";
import { ArtifactList } from "./Artifacts";
import { TitleField } from "./TitleField";

interface Props {
  itemId: string;
  workspaceId: string;
  projects: Project[];
  blockerRequest: number;
  /** Playing the exit animation; the drawer no longer takes input. */
  leaving?: boolean;
  onOpen: (id: string) => void;
  /** Opens the Architecture tab's touch map at a component; without it the Components field is not clickable. */
  onComponent?: ((projectId: string, scope: string | null, component: string) => void) | undefined;
  /** Opens one of the item's artifacts in the Artifacts tab. */
  onArtifact: (projectId: string, artifactId: string) => void;
  onClose: () => void;
  /** Sidebar beside the page, a modal panel over it, or the whole view. */
  layout: ItemLayout;
  onLayout: (layout: ItemLayout) => void;
  /** Parks the item in the tray at the bottom of the window. */
  onMinimise: () => void;
}

type Sized = { width: number | null; onWidth: (width: number | null) => void };
/** A sidebar dragged to a width sets the --drawer-width token on itself. */
const widthStyle = (sized: Sized | null) => (sized?.width ? ({ "--drawer-width": `${sized.width}px` } as CSSProperties) : undefined);

/** The item's frame for its layout: a modal sits on a scrim that closes it when clicked. */
function Frame({ layout, leaving, onClose, children }: { layout: ItemLayout; leaving: boolean; onClose: () => void; children: ReactNode }) {
  if (layout !== "modal") return children;
  return (
    <div
      className={`${styles.scrim} ${leaving ? styles.scrimLeaving : ""}`}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}

/** Key, layout, minimise and close: the bar along the top of the sheet. */
function Head({
  itemKey,
  layout,
  onLayout,
  onMinimise,
  onClose,
}: {
  itemKey: string | null;
  layout: ItemLayout;
  onLayout: (l: ItemLayout) => void;
  onMinimise?: () => void;
  onClose: () => void;
}) {
  return (
    <div className={styles.head}>
      <ItemKey value={itemKey} />
      <span className={styles.grow} />
      <span className={styles.picker}>
        <ItemLayoutPicker layout={layout} onLayout={onLayout} />
      </span>
      {onMinimise && (
        <button type="button" className="btn btn-ghost" aria-label="Minimise" title="Minimise to the tray (m)" onClick={onMinimise}>
          <Minus size={16} strokeWidth={1.5} />
        </button>
      )}
      <button type="button" className="btn btn-ghost" aria-label="Close" title="Close (Esc)" onClick={onClose}>
        <X size={16} strokeWidth={1.5} />
      </button>
    </div>
  );
}

export function Drawer({
  itemId,
  workspaceId,
  projects,
  blockerRequest,
  leaving = false,
  onOpen,
  onComponent,
  onArtifact,
  onClose,
  layout,
  onLayout,
  onMinimise,
}: Props) {
  const item = useItem(itemId);
  const [width, setWidth] = useDrawerWidth();
  const sized = layout === "sidebar" ? { width, onWidth: setWidth } : null;
  const className = `${styles.drawer} ${styles[layout]} ${leaving ? styles.leaving : ""}`;
  if (leaving && !item.data) return null;
  if (item.error) {
    return (
      <Frame layout={layout} leaving={leaving} onClose={onClose}>
        <aside className={className} aria-label="Item" style={widthStyle(sized)}>
          {sized && <DrawerResizer {...sized} />}
          <Head itemKey={null} layout={layout} onLayout={onLayout} onClose={onClose} />
          <div className={styles.body}>
            <p className="caption">{item.error instanceof ApiError && item.error.status === 404 ? "This item no longer exists." : item.error.message}</p>
          </div>
        </aside>
      </Frame>
    );
  }
  if (!item.data) return null;
  return (
    <Frame layout={layout} leaving={leaving} onClose={onClose}>
      <DrawerBody
        key={item.data.id}
        item={item.data}
        workspaceId={workspaceId}
        projects={projects}
        blockerRequest={blockerRequest}
        className={className}
        leaving={leaving}
        onOpen={onOpen}
        onComponent={onComponent}
        onArtifact={onArtifact}
        onClose={onClose}
        layout={layout}
        onLayout={onLayout}
        onMinimise={onMinimise}
        sized={sized}
      />
    </Frame>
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
  onComponent,
  onArtifact,
  onClose,
  layout,
  onLayout,
  onMinimise,
  sized,
}: Omit<Props, "itemId"> & { item: ItemDetail; className: string; sized: Sized | null }) {
  const qc = useQueryClient();
  const project = useProject(item.projectId).data;
  const commits = useItemCommits(item.id).data;
  const update = useUpdateItem();
  const move = useMoveItem();
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Ref | null>(null);
  const [generation, setGeneration] = useState(0);
  const [refRequest, setRefRequest] = useState<{ n: number; type: RefType }>({
    n: 0,
    type: "file",
  });
  const [linkRequest, setLinkRequest] = useState<{
    section: LinkSection;
    n: number;
  } | null>(null);

  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.code === "conflict") setConflict(true);
    else setError(err instanceof Error ? err.message : String(err));
  };
  const save = (patch: ItemPatch, baseRevision = item.revision) =>
    update.mutate(
      {
        id: item.id,
        projectId: item.projectId,
        ...patch,
        expectedRevision: baseRevision,
      },
      { onError: fail, onSuccess: () => setError(null) },
    );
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
    <aside className={className} aria-label="Item" aria-hidden={leaving || undefined} style={widthStyle(sized)}>
      {sized && !leaving && <DrawerResizer {...sized} />}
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
      <Head itemKey={item.key} layout={layout} onLayout={onLayout} onMinimise={onMinimise} onClose={onClose} />
      <div className={styles.body} key={generation}>
        {/* Two columns when the sheet is wide (modal, full screen): the writing on the left, the facts on the right.
            In a sidebar both are one column, in the order the fields had before. */}
        <div className={styles.main}>
          <div className={styles.top}>
            <TitleField value={item.title} revision={item.revision} onSave={(title, base) => save({ title }, base)} />
          </div>

          <Actions
            statuses={statuses}
            status={item.status}
            onMove={(status) =>
              move.mutate(
                {
                  id: item.id,
                  projectId: item.projectId,
                  status,
                  expectedRevision: item.revision,
                },
                { onError: fail },
              )
            }
          />

          <div className={styles.details}>
            <MarkdownField value={item.details ?? ""} revision={item.revision} onSave={(details, base) => save({ details: details || null }, base)} />
          </div>
        </div>
        <div className={styles.side}>
          <dl className={styles.fields}>
            <dt>Status</dt>
            <dd>
              <InlineSelect
                field
                label="Status"
                value={item.status}
                options={statuses.map((s) => ({
                  value: s.key,
                  label: s.label,
                  content: (
                    <>
                      <KindDot kind={s.kind} />
                      {s.label}
                    </>
                  ),
                }))}
                onChange={(status) =>
                  move.mutate(
                    {
                      id: item.id,
                      projectId: item.projectId,
                      status,
                      expectedRevision: item.revision,
                    },
                    { onError: fail },
                  )
                }
              />
            </dd>
            <dt>Milestone</dt>
            <dd>
              <InlineSelect<string | null>
                field
                label="Milestone"
                value={item.milestone}
                options={[
                  ...milestones.map((m) => ({
                    value: m,
                    label: m,
                    content: <MilestoneOption name={m} />,
                  })),
                  {
                    value: null,
                    label: "No milestone",
                    content: <span className={styles.none}>No milestone</span>,
                  },
                ]}
                onChange={(milestone) => save({ milestone })}
                onCreate={(milestone) => save({ milestone })}
                createPlaceholder="Milestone"
              />
            </dd>
            <dt>Priority</dt>
            <dd>
              <InlineSelect
                field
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
            </dd>
          </dl>

          <div className={styles.tags}>
            <TagsField tags={item.tags} onChange={(tags) => save({ tags })} />
          </div>
          <RefList
            refs={item.refs.filter((r) => r.type !== "artifact")}
            projectId={item.projectId}
            onOpenFile={setViewing}
            onAdd={async (ref) => {
              await api.addRef(item.id, ref);
              refresh();
            }}
            onRemove={(ref) => api.removeRef(item.id, ref.id).then(refresh, fail)}
            request={refRequest.n}
            requestType={refRequest.type}
          />
          <ArtifactList
            projectId={item.projectId}
            itemId={item.id}
            refs={item.refs}
            onOpen={onArtifact}
            onUnlink={(ref) => api.removeRef(item.id, ref.id).then(refresh, fail)}
          />
          <CommitList
            commits={commits}
            projectId={item.projectId}
            onAttach={(c) => api.addRef(item.id, { type: "commit", target: c.sha }).then(refresh, fail)}
          />
          <ComponentList item={item} onOpen={onComponent ? (key) => onComponent(item.projectId, item.milestone, key) : undefined} />
          <LinkList
            item={item}
            workspaceId={workspaceId}
            statusLabel={statusLabel}
            projectName={projectName}
            blockerRequest={blockerRequest}
            request={linkRequest}
            onOpen={onOpen}
            onAdd={addLink}
            onRemove={removeLink}
          />
          <AddRow
            refs={item.refs.every((r) => r.type === "artifact")}
            artifacts={!item.refs.some((r) => r.type === "artifact")}
            links={item.links}
            onRef={(type) => setRefRequest((r) => ({ n: r.n + 1, type }))}
            onLink={(section) => setLinkRequest((r) => ({ section, n: (r?.n ?? 0) + 1 }))}
          />
        </div>
      </div>

      <footer className={styles.footer}>
        <span className={`mono-sm ${styles.id}`} title="Item id: put it in commit messages">
          {item.id}
        </span>
        <span className="caption">
          Created {stamp(item.createdAt, false)} · updated {stamp(item.updatedAt, true)}
        </span>
        <span className={styles.grow} />
        <ConfirmDelete
          label="Delete item"
          onConfirm={() =>
            api.deleteItem(item.id).then(() => {
              onClose();
              qc.removeQueries({ queryKey: keys.item(item.id) });
              void qc.invalidateQueries({
                queryKey: keys.board(item.projectId),
              });
            }, fail)
          }
        />
      </footer>
      {viewing && <FileViewer itemId={item.id} fileRef={viewing} onClose={() => setViewing(null)} />}
    </aside>
  );
}

function MilestoneOption({ name }: { name: string }) {
  return (
    <>
      <Flag size={13} strokeWidth={2} aria-hidden="true" className={styles.flag} />
      {name}
    </>
  );
}

const first = (statuses: Status[], ...kinds: StatusKind[]) => {
  for (const kind of kinds) {
    const found = statuses.find((s) => s.kind === kind);
    if (found) return found;
  }
  return null;
};

/** The next step for the item's status, in words: start it, hand it over to check, close it, send it back, reopen it. */
function Actions({ statuses, status, onMove }: { statuses: Status[]; status: string; onMove: (status: string) => void }) {
  const kind = statuses.find((s) => s.key === status)?.kind;
  if (!kind) return null;
  const done = first(statuses, "done");
  const active = first(statuses, "active");
  const review = first(statuses, "review");
  const back = first(statuses, "active", "backlog");
  const button = (to: Status | null, label: string, icon: React.ReactNode, primary = false) =>
    to && (
      <button type="button" className={`btn ${primary ? styles.primary : ""}`} title={`Move to ${to.label}`} onClick={() => onMove(to.key)}>
        {icon}
        {label}
      </button>
    );
  const arrow = <ArrowRight size={14} strokeWidth={2.5} aria-hidden="true" />;
  const check = <Check size={14} strokeWidth={2.5} aria-hidden="true" />;
  return (
    <div className={styles.actions}>
      {kind === "backlog" && button(active, "Start", arrow, true)}
      {kind === "active" && button(review, "Ready to check", arrow, true)}
      {kind === "active" && button(done, "Mark done", check, !review)}
      {kind === "review" && button(back, "Send back", <Undo2 size={14} strokeWidth={2} aria-hidden="true" />)}
      {kind === "review" && button(done, "Mark done", check, true)}
      {kind === "done" && button(back, "Reopen", <RotateCcw size={14} strokeWidth={2} aria-hidden="true" />)}
    </div>
  );
}

const ADD: { section: LinkSection; label: string }[] = [
  { section: "blockedBy", label: "blocker" },
  { section: "blocks", label: "blocks" },
  { section: "relates", label: "related" },
];

/** One line of "+ ref + blocker …" for the kinds of reference the item has none of yet, instead of an empty section each. */
function AddRow({
  refs,
  artifacts,
  links,
  onRef,
  onLink,
}: {
  refs: boolean;
  /** No artifact is linked yet: offer to link one. */
  artifacts: boolean;
  links: ItemDetail["links"];
  onRef: (type: RefType) => void;
  onLink: (section: LinkSection) => void;
}) {
  const sections = ADD.filter(({ section }) => links[section].length === 0);
  if (!refs && !artifacts && sections.length === 0) return null;
  return (
    <div className={styles.addRow}>
      <span className="label">Add</span>
      {refs && (
        <button type="button" className="add" onClick={() => onRef("file")}>
          + ref
        </button>
      )}
      {artifacts && (
        <button type="button" className="add" onClick={() => onRef("artifact")}>
          + artifact
        </button>
      )}
      {sections.map(({ section, label }) => (
        <button key={section} type="button" className="add" onClick={() => onLink(section)}>
          + {label}
        </button>
      ))}
    </div>
  );
}
