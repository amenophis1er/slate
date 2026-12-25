import { useSortable } from "@dnd-kit/sortable";
import { ArrowUp, Flag, ListChecks, LockKeyhole, MessageCircleQuestion, Paperclip, SearchCheck, UserRound } from "lucide-react";
import { type ButtonHTMLAttributes, type Ref, useState } from "react";
import type { ChecklistProgress } from "@slate/core/ticks";
import type { ItemSummary } from "../api";
import { CommitMark, useCommitSummary } from "./Commits";
import { PrMark, useItemPullRequests } from "./PullRequests";
import styles from "./Card.module.css";

interface FaceProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  item: ItemSummary;
  selected?: boolean;
  /** The key of the first open blocker (or a fallback word), shown with a lock. */
  waitingOn?: string;
  /** Kanban spells the blocker out ("Waiting on SLT-4"); the list shows the key alone. */
  verbose?: boolean;
  dragging?: boolean;
  /** It is in a done column: points still left on its checklist stand out. */
  finished?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
}

/** "4/9": how much of an item's checklist is ticked. */
export function ChecklistMark({ done, total, finished = false }: ChecklistProgress & { finished?: boolean }) {
  const left = total - done;
  const said = left === 0 ? `All ${total} checklist points ticked` : `${done} of ${total} checklist points ticked${finished ? ", though it is done" : ""}`;
  return (
    <span className={styles.checklist} data-state={left === 0 ? "all" : finished ? "left" : undefined} role="img" aria-label={said} title={said}>
      <ListChecks aria-hidden="true" />
      {done}/{total}
    </span>
  );
}

/** How many questions of the item's thread, or findings of its reviews, are open. */
function OpenMark({ of, count, finished }: { of: "question" | "finding"; count: number; finished: boolean }) {
  const Icon = of === "question" ? MessageCircleQuestion : SearchCheck;
  const said = `${count} open ${of}${count === 1 ? "" : "s"}${finished ? ", though it is done" : ""}`;
  return (
    <span className={styles.open} data-state={finished ? "left" : undefined} role="img" aria-label={said} title={said}>
      <Icon aria-hidden="true" />
      {count}
    </span>
  );
}

/**
 * An item as Strata's ItemRow draws it (`st-board-item`: key, title, tag and milestone, high priority, blocker), plus
 * what Slate also shows on a card: who holds a claim, its pull request, related commits and the ref count. ItemRow's markup is
 * reproduced rather than used because it takes no ref (drag and drop needs one) and no extra content.
 */
export function ItemFace({ item, selected = false, waitingOn, verbose = false, dragging = false, finished = false, buttonRef, className = "", ...props }: FaceProps) {
  const commits = useCommitSummary(item.id);
  const prs = useItemPullRequests(item.id);
  const [copied, setCopied] = useState(false);
  const tag = item.tags[0];
  const blockers = item.blockedBy.map((b) => b.title).join(", ");
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`st-board-item ${styles.item} ${dragging ? styles.dragging : ""} ${className}`}
      aria-pressed={selected}
      {...props}
    >
      {item.key && (
        <code
          className={styles.key}
          title={copied ? "Copied" : `Copy ${item.key}`}
          onClick={(e) => {
            e.stopPropagation();
            void navigator.clipboard?.writeText(item.key!).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            });
          }}
        >
          {copied ? "Copied" : item.key}
        </code>
      )}
      <strong>{item.title}</strong>
      <span className="st-item-meta">
        <span title={item.tags.length > 1 ? item.tags.join(" · ") : undefined}>
          {/* Text, not a span: Strata sizes the meta's last span as the milestone column. */}
          {item.tags.length > 1 ? `${tag} +${item.tags.length - 1}` : tag}
        </span>
        <span>
          {item.milestone && (
            <>
              <Flag aria-hidden="true" />
              {item.milestone}
            </>
          )}
        </span>
      </span>
      {item.priority >= 3 && <ArrowUp className="st-high-priority" aria-label="High priority" />}
      {(item.checklist || item.openQuestions || item.openFindings || item.claim || commits || prs || (item.refCount > 0 && !item.blocked)) && (
        <span className={styles.extras}>
          {item.checklist && <ChecklistMark {...item.checklist} finished={finished} />}
          {item.openQuestions && <OpenMark of="question" count={item.openQuestions} finished={finished} />}
          {item.openFindings && <OpenMark of="finding" count={item.openFindings} finished={finished} />}
          {item.claim && (
            <span className={styles.claim} title={`Claimed by ${item.claim.by} until ${new Date(item.claim.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}>
              <UserRound aria-hidden="true" />
              {item.claim.by.split(/[\\/]/).filter(Boolean).at(-1) ?? item.claim.by}
            </span>
          )}
          <PrMark prs={prs} />
          <CommitMark summary={commits} />
          {item.refCount > 0 && (
            <span className={styles.refs} aria-label={`${item.refCount} refs`}>
              <Paperclip aria-hidden="true" />
              {item.refCount}
            </span>
          )}
        </span>
      )}
      {item.blocked && (
        <span className="st-blocker" title={blockers ? `Blocked by ${blockers}` : "Blocked"} aria-label={`Blocked by ${blockers || "another item"}`}>
          <LockKeyhole aria-hidden="true" />
          {verbose ? "Waiting on " : ""}
          {waitingOn ?? "Blocked"}
          {item.blockedBy.length > 1 && ` +${item.blockedBy.length - 1}`}
        </span>
      )}
    </button>
  );
}

interface CardProps {
  item: ItemSummary;
  column: string;
  selected: boolean;
  waitingOn?: string;
  verbose: boolean;
  finished: boolean;
  onOpen: (id: string) => void;
}

/** An item on the board that can be dragged to another lane or place (pointer or keyboard) and opens on click. */
export function Card({ item, column, selected, waitingOn, verbose, finished, onOpen }: CardProps) {
  const { setNodeRef, attributes, listeners, isDragging } = useSortable({ id: item.id, data: { column } });
  // The button is already a button; selection is aria-pressed, not dnd-kit's.
  const { role: _role, "aria-pressed": _pressed, "aria-roledescription": _description, ...dnd } = attributes;
  return (
    <ItemFace
      buttonRef={setNodeRef}
      item={item}
      selected={selected}
      waitingOn={waitingOn}
      verbose={verbose}
      finished={finished}
      data-card-id={item.id}
      className={isDragging ? styles.origin : ""}
      aria-roledescription="card"
      {...dnd}
      {...listeners}
      onClick={() => onOpen(item.id)}
      onKeyDown={(e) => {
        listeners?.onKeyDown?.(e);
        if (!e.defaultPrevented && e.key === "Enter") onOpen(item.id);
      }}
    />
  );
}
