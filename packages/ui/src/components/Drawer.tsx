import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, CircleDot, Clipboard, Flag, LoaderCircle, Minus, Plus, RotateCcw, Signal, Trash2, Undo2, X } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type ItemLayout, useDrawerWidth } from "../itemLayout";
import { ApiError, type ItemDetail, type Project, type Ref, type RefType, type Status, type StatusKind, api } from "../api";
import { isEditable } from "../keys";
import { keys, useArtifacts, useCardEdits, useItem, useItemArtifacts, useItemCommits, useItemPrs, useMoveItem, useProject } from "../queries";
import { useCardChanges } from "../cardSaves";
import { stamp } from "../time";
import { Button, Drawer as Sheet, ItemBody, ItemProperties, PropertyField, TooltipButton } from "../vendor/strata";
import { ArtifactList } from "./Artifacts";
import { CardNotices } from "./CardNotices";
import { ColumnTimes } from "./ColumnTimes";
import { CommitList } from "./CommitList";
import { ComponentList } from "./ComponentList";
import styles from "./Drawer.module.css";
import { DrawerResizer } from "./DrawerResizer";
import { FileViewer } from "./FileViewer";
import { ItemIssues } from "./Issues";
import { ItemLayoutPicker } from "./ItemLayoutPicker";
import { type LinkSection, LinkList } from "./LinkList";
import { MarkdownField } from "./MarkdownField";
import { NoticeBar } from "./NoticeBar";
import { PRIORITY_NAMES } from "./PriorityGlyph";
import { RefForm, RefList } from "./RefList";
import { TagsField } from "./TagsField";
import { Reviews } from "./Reviews";
import { type Drafts, NO_DRAFTS, Thread } from "./Thread";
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

/** Slate's layouts by Strata's names for them. */
const MODE = { sidebar: "drawer", modal: "modal", full: "full" } as const;

/** A phone has room for one layout: the item takes the view, whatever was picked. */
const PHONE = "(max-width: 640px)";
function usePhone(): boolean {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches);
  useEffect(() => {
    const media = window.matchMedia(PHONE);
    const change = () => setPhone(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return phone;
}

type HeadProps = {
  itemKey: string | null;
  layout: ItemLayout;
  phone: boolean;
  onLayout: (l: ItemLayout) => void;
  onMinimise?: (() => void) | undefined;
  onClose: () => void;
};

/** The item's key, a click copies it. */
function CopyKey({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      className="st-item-key"
      aria-label={`Copy key ${value}`}
      title={copied ? "Copied" : "Copy the item key: put it in commit messages"}
      onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true))}
    >
      <code>{value}</code>
      {copied ? <Check aria-hidden="true" /> : <Clipboard aria-hidden="true" />}
    </button>
  );
}

/** Key, layout, minimise and close: the bar along the top of the sheet. */
function Head({ itemKey, layout, phone, onLayout, onMinimise, onClose }: HeadProps) {
  return (
    <div className="st-item-head">
      {itemKey && <CopyKey value={itemKey} />}
      {phone ? <span className={styles.grow} /> : <ItemLayoutPicker layout={layout} onLayout={onLayout} />}
      {onMinimise && (
        <TooltipButton label="Minimise" hint="Minimise to the tray (M)" onClick={onMinimise}>
          <Minus aria-hidden="true" />
        </TooltipButton>
      )}
      <TooltipButton label="Close" hint="Close (Esc)" onClick={onClose}>
        <X aria-hidden="true" />
      </TooltipButton>
    </div>
  );
}

export function Drawer({ itemId, workspaceId, projects, blockerRequest, leaving = false, onOpen, onComponent, onArtifact, onClose, layout, onLayout, onMinimise }: Props) {
  const item = useItem(itemId);
  const [width, setWidth] = useDrawerWidth();
  const phone = usePhone();
  const mode = phone ? "full" : MODE[layout];
  const frame = useRef<HTMLDivElement>(null);
  // The exit animation is drawn from an attribute on Strata's panel, which takes no class of its own.
  useLayoutEffect(() => {
    frame.current?.toggleAttribute("data-leaving", leaving);
  }, [leaving]);
  if (leaving && !item.data) return null;
  const sized = mode === "drawer" && !leaving ? { width, onWidth: setWidth } : null;
  const head = (itemKey: string | null, minimise?: () => void) => (
    <Head itemKey={itemKey} layout={layout} phone={phone} onLayout={onLayout} onMinimise={minimise} onClose={onClose} />
  );
  let content: ReactNode;
  // What is on show stays when it cannot be read again, as while slate is stopped: the user may be writing in it.
  if (item.error && (!item.data || (item.error instanceof ApiError && item.error.status === 404))) {
    content = (
      <>
        {head(null)}
        <div className="st-item-scroll">
          <p className={styles.gone}>{item.error instanceof ApiError && item.error.status === 404 ? "This item no longer exists." : item.error.message}</p>
        </div>
      </>
    );
  } else if (item.data) {
    content = (
      <DrawerBody
        key={item.data.id}
        item={item.data}
        workspaceId={workspaceId}
        projects={projects}
        blockerRequest={blockerRequest}
        onOpen={onOpen}
        onComponent={onComponent}
        onArtifact={onArtifact}
        onClose={onClose}
        head={head(item.data.key, onMinimise)}
      />
    );
  } else content = head(null);
  return (
    <Sheet
      ref={frame}
      mode={mode}
      label={`${item.data?.key ?? "Item"} item details`}
      {...(mode === "drawer" && width ? { width } : {})}
      close={onClose}
      // App closes the item on Escape through the address; a key it leaves (one typed in a field) only leaves the field.
      onEscape={() => {
        if (!isEditable(document.activeElement)) onClose();
      }}
    >
      <aside className={styles.sheet} aria-label="Item" aria-hidden={leaving || undefined}>
        {sized && <DrawerResizer {...sized} />}
        {!leaving && <CardNotices openId={itemId} />}
        {content}
      </aside>
      {!leaving && <NoticeBar openId={itemId} onOpen={onOpen} />}
    </Sheet>
  );
}

type BodyProps = Pick<Props, "workspaceId" | "projects" | "blockerRequest" | "onOpen" | "onComponent" | "onArtifact" | "onClose"> & {
  item: ItemDetail;
  head: ReactNode;
};

function DrawerBody({ item, workspaceId, projects, blockerRequest, onOpen, onComponent, onArtifact, onClose, head }: BodyProps) {
  const qc = useQueryClient();
  const project = useProject(item.projectId).data;
  const commits = useItemCommits(item.id).data;
  const prs = useItemPrs(item.id, item.refs.some((r) => r.type === "pr")).data;
  const projectArtifacts = useArtifacts(item.projectId).data;
  const itemArtifacts = useItemArtifacts(item.projectId, item.id).data;
  const { save, tick } = useCardEdits(item);
  const unsaved = useCardChanges().some((c) => c.card.id === item.id);
  const move = useMoveItem();
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Ref | null>(null);
  const [generation, setGeneration] = useState(0);
  const [linkingArtifact, setLinkingArtifact] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [drafts, setDrafts] = useState<Drafts>(NO_DRAFTS);

  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.code === "conflict") setConflict(true);
    else setError(err instanceof Error ? err.message : String(err));
  };
  const moveTo = (status: string) => move.mutate({ id: item.id, projectId: item.projectId, status, expectedRevision: item.revision }, { onError: fail });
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
  const addRef = async (ref: { type: RefType; target: string; label: string | null }) => {
    await api.addRef(item.id, ref);
    refresh();
  };
  const removeRef = (ref: Ref) => api.removeRef(item.id, ref.id).then(refresh, fail);

  const statuses = project?.statuses ?? [];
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
  const remove = () =>
    api.deleteItem(item.id).then(() => {
      onClose();
      qc.removeQueries({ queryKey: keys.item(item.id) });
      void qc.invalidateQueries({ queryKey: keys.board(item.projectId) });
    }, fail);

  // The Artifacts block shows when the item has one or its project has any to link; another project's links from References.
  const hasArtifacts = (itemArtifacts?.length ?? 0) > 0 || item.refs.some((r) => r.type === "artifact");
  const showArtifacts = hasArtifacts || linkingArtifact || (projectArtifacts?.length ?? 0) > 0;
  const saving = unsaved || move.isPending;

  return (
    <>
      {conflict && (
        <div className={styles.bar} role="alert">
          Changed elsewhere. Reload to see the latest.
          <Button onClick={() => void reload()}>Reload</Button>
        </div>
      )}
      {error && !conflict && (
        <div className={styles.bar} role="alert">
          {error}
          <Button onClick={() => setError(null)}>Dismiss</Button>
        </div>
      )}
      {head}
      <ItemBody
        key={generation}
        properties={
          <>
            <ItemProperties>
              <StatusField statuses={statuses} status={item.status} label={statusLabel(item.status, item.projectId)} onMove={moveTo} />
              <MilestoneField milestones={project?.milestones ?? []} value={item.milestone} onChange={(milestone) => save({ milestone })} />
              <PropertyField
                label="Priority"
                Icon={Signal}
                value={PRIORITY_NAMES[item.priority] ?? "None"}
                options={[3, 2, 1, 0].map((p) => PRIORITY_NAMES[p]!)}
                onChange={(name) => save({ priority: PRIORITY_NAMES.indexOf(name) })}
              />
              <TagsField tags={item.tags} onChange={(tags) => save({ tags })} />
            </ItemProperties>
            <div className={`st-item-sources ${styles.sources}`}>
              <RefList
                refs={item.refs.filter((r) => r.type !== "artifact")}
                projectId={item.projectId}
                noFiles={project?.noRepository === true}
                prs={prs?.refs}
                onOpenFile={setViewing}
                onAdd={addRef}
                onRemove={removeRef}
              />
              {showArtifacts && (
                <div className={styles.block}>
                  <div className="st-item-heading">
                    <h3>Artifacts</h3>
                    <button type="button" className="st-light-btn" aria-expanded={linkingArtifact} onClick={() => setLinkingArtifact((v) => !v)}>
                      <Plus aria-hidden="true" />
                      Artifact
                    </button>
                  </div>
                  {linkingArtifact && <RefForm types={["artifact"]} onAdd={addRef} onDone={() => setLinkingArtifact(false)} />}
                  <ArtifactList projectId={item.projectId} itemId={item.id} refs={item.refs} onOpen={onArtifact} onUnlink={removeRef} />
                </div>
              )}
              {item.issues && (
                <div className={styles.block}>
                  <div className="st-item-heading">
                    <h3>Reported as</h3>
                  </div>
                  <ItemIssues issues={item.issues} />
                </div>
              )}
              <CommitList commits={commits} projectId={item.projectId} onAttach={(c) => api.addRef(item.id, { type: "commit", target: c.sha }).then(refresh, fail)} />
              <ColumnTimes itemId={item.id} statuses={statuses} />
              <ComponentList item={item} onOpen={onComponent ? (key) => onComponent(item.projectId, item.milestone, key) : undefined} />
            </div>
          </>
        }
      >
        <div className="st-subject">
          <TitleField value={item.title} onSave={(title, seen) => save({ title }, { title: seen })} />
          <Actions statuses={statuses} status={item.status} onMove={moveTo} />
        </div>
        <MarkdownField value={item.details ?? ""} onSave={(details, seen) => save({ details: details || null }, { details: seen })} onTick={tick} />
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
        <Reviews itemId={item.id} projectId={item.projectId} drafts={drafts} onDrafts={setDrafts} />
        <Thread itemId={item.id} projectId={item.projectId} drafts={drafts} onDrafts={setDrafts} />
      </ItemBody>
      <div className="st-item-foot">
        <small title={`Created ${stamp(item.createdAt, false)} · id ${item.id}`}>
          {saving ? <LoaderCircle aria-hidden="true" className={styles.spin} /> : <Check aria-hidden="true" />}
          {saving ? "Saving…" : `Saved · updated ${stamp(item.updatedAt, true)}`}
        </small>
        {deleting ? (
          <div>
            Delete {item.key ?? "this item"}?
            <button type="button" autoFocus onClick={() => setDeleting(false)}>
              Cancel
            </button>
            <button type="button" className="st-danger" onClick={() => void remove()}>
              Delete
            </button>
          </div>
        ) : (
          <button type="button" className="st-delete-item" onClick={() => setDeleting(true)}>
            <Trash2 aria-hidden="true" />
            Delete item
          </button>
        )}
      </div>
      {viewing && <FileViewer itemId={item.id} fileRef={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

/** The project's columns by their labels; until the project loads, the item's own status alone. */
function StatusField({ statuses, status, label, onMove }: { statuses: Status[]; status: string; label: string; onMove: (status: string) => void }) {
  const known = statuses.some((s) => s.key === status);
  const options = known ? statuses.map((s) => s.label) : [label, ...statuses.map((s) => s.label)];
  return (
    <PropertyField
      label="Status"
      Icon={CircleDot}
      value={label}
      options={options}
      onChange={(next) => {
        const to = statuses.find((s) => s.label === next);
        if (to && to.key !== status) onMove(to.key);
      }}
    />
  );
}

const NO_MILESTONE = "No milestone";
const NEW_MILESTONE = "New milestone…";

/** The project's milestones, none, or a new one typed in place. */
function MilestoneField({ milestones, value, onChange }: { milestones: string[]; value: string | null; onChange: (milestone: string | null) => void }) {
  const [creating, setCreating] = useState(false);
  const [text, setText] = useState("");
  const names = value && !milestones.includes(value) ? [...milestones, value] : milestones;
  const done = () => {
    setCreating(false);
    setText("");
  };
  return (
    <>
      <PropertyField
        label="Milestone"
        Icon={Flag}
        value={value ?? NO_MILESTONE}
        options={[...names, NO_MILESTONE, NEW_MILESTONE]}
        onChange={(next) => {
          if (next === NEW_MILESTONE) setCreating(true);
          else onChange(next === NO_MILESTONE ? null : next);
        }}
      />
      {creating && (
        <input
          autoFocus
          className={styles.newMilestone}
          aria-label="New milestone"
          placeholder="Milestone + Enter"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={done}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (text.trim()) onChange(text.trim());
              done();
            } else if (e.key === "Escape") {
              e.preventDefault();
              done();
            }
          }}
        />
      )}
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
  const button = (to: Status | null, label: string, icon: ReactNode, primary = false) =>
    to && (
      <Button key={label} tone={primary ? "primary" : "outline"} title={`Move to ${to.label}`} onClick={() => onMove(to.key)}>
        {icon}
        {label}
      </Button>
    );
  const arrow = <ArrowRight aria-hidden="true" />;
  const check = <Check aria-hidden="true" />;
  const buttons = [
    kind === "backlog" && button(active, "Start", arrow, true),
    kind === "active" && button(review, "Ready to check", arrow, true),
    kind === "active" && button(done, "Mark done", check, !review),
    kind === "review" && button(done, "Mark done", check, true),
    kind === "review" && button(back, "Send back", <Undo2 aria-hidden="true" />),
    kind === "done" && button(back, "Reopen", <RotateCcw aria-hidden="true" />, true),
  ].filter(Boolean);
  if (buttons.length === 0) return null;
  return <div className="st-workflow">{buttons}</div>;
}
