import { useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, MessageCircleQuestion, Plus, StickyNote, Trash2 } from "lucide-react";
import { type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction, useEffect, useRef, useState } from "react";
import { type Message, api } from "../api";
import { since } from "../home";
import { keys, useProjectMessages, useThread } from "../queries";
import { DEFAULT_WAKES, authorOf, byWhom, shownOf, wakesLine } from "../thread";
import { Button } from "../vendor/strata";
import { INERT, Markdown } from "./Markdown";
import styles from "./Thread.module.css";

const label = (m: { key: string | null; id: string }) => m.key ?? m.id;

interface Draft {
  kind: "note" | "question";
  text: string;
}

/** What is being written, a message, answers by their question and reasons by the finding they decline: kept by who shows the thread, so that nothing drawn anew loses it. */
export interface Drafts {
  message: Draft | null;
  answers: Record<string, string>;
  reasons: Record<string, string>;
}
export const NO_DRAFTS: Drafts = { message: null, answers: {}, reasons: {} };

interface Props {
  /** The card; null for what is on the project itself, which is a page of its own. */
  itemId: string | null;
  projectId: string;
  drafts: Drafts;
  onDrafts: Dispatch<SetStateAction<Drafts>>;
}

/** What agents and the user left on the card, or on the project itself: handoffs, questions and notes, oldest first, and a place to write. */
export function Thread({ itemId, projectId, drafts, onDrafts }: Props) {
  const qc = useQueryClient();
  const onItem = useThread(itemId);
  const onProject = useProjectMessages(itemId === null ? projectId : null);
  const thread = itemId === null ? onProject : onItem;
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const section = useRef<HTMLElement>(null);
  const draft = drafts.message;
  /** Questions the user settled or was answering here: like one whose answer is being written, they stay where they are in a long thread. */
  const [kept, setKept] = useState<string[]>([]);
  const keep = (id: string) => setKept((ids) => (ids.includes(id) ? ids : [...ids, id]));
  const onDraft = (message: Draft | null) => onDrafts((d) => ({ ...d, message }));
  const onAnswer = (id: string, text: string | null) =>
    onDrafts((d) => {
      const { [id]: _, ...answers } = d.answers;
      return { ...d, answers: text === null ? answers : { ...answers, [id]: text } };
    });
  const messages = thread.data?.messages ?? [];
  const shown = all ? messages : shownOf(messages, new Set([...kept, ...Object.keys(drafts.answers)]));

  const own = itemId === null ? [keys.projectMessages(projectId)] : [keys.item(itemId), keys.board(projectId)];
  const refresh = () => Promise.all([...own.map((queryKey) => qc.invalidateQueries({ queryKey })), qc.invalidateQueries({ queryKey: keys.questions }), qc.invalidateQueries({ queryKey: keys.overview })]);
  /** Whether it was done; what went wrong is said under the thread. */
  const run = async (change: () => Promise<unknown>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await change();
      await refresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const focusOn = (selector: string) => section.current?.querySelector<HTMLElement>(selector)?.focus();
  const write = (kind: Draft["kind"]) => {
    if (draft?.kind !== kind) return onDraft({ kind, text: draft?.text ?? "" });
    // Again closes it, but for one with words in it, as Escape does.
    if (draft.text.trim() === "") onDraft(null);
    else focusOn("[data-draft=message]");
  };
  const post = async ({ kind, text }: Draft) => {
    if (!(await run(() => (itemId === null ? api.postProjectMessage(projectId, { kind, text }) : api.postMessage(itemId, { kind, text }))))) return focusOn("[data-draft=message]");
    onDraft(null);
    heading.current?.focus();
  };

  const adds = (
    <span className={styles.adds}>
      {(["note", "question"] as const).map((kind) => (
        <button key={kind} type="button" className="st-light-btn" aria-expanded={draft?.kind === kind} data-write={kind} disabled={busy} onClick={() => write(kind)}>
          <Plus aria-hidden="true" />
          {kind === "note" ? "Note" : "Question"}
        </button>
      ))}
    </span>
  );

  return (
    <section ref={section} className={styles.thread} aria-label={itemId === null ? "Messages" : "Thread"}>
      {itemId === null ? (
        <>
          <div className="st-plan-top">
            <h1 ref={heading} tabIndex={-1}>
              Messages
            </h1>
            {adds}
          </div>
          <p className={styles.about}>What everyone working on this project should know. When agents open the board or take a card, they get the newest notes, up to five from the last 14 days, and open questions for them.</p>
        </>
      ) : (
        <div className="st-item-heading">
          <h3 ref={heading} tabIndex={-1}>
            Thread {messages.length > 0 && <code>{messages.length}</code>}
          </h3>
          {adds}
        </div>
      )}
      {thread.error && !thread.data && (
        <p className={styles.error} role="alert">
          {itemId === null ? "The messages" : "The thread"} did not load: {thread.error.message} <Button onClick={() => void thread.refetch()}>Try again</Button>
        </p>
      )}
      {thread.data && messages.length === 0 && !draft && <p className={styles.empty}>{itemId === null ? "Nothing here yet." : "Nothing here yet. Agents leave handoffs and questions here, for each other and for you."}</p>}
      {shown.length < messages.length && (
        <button type="button" className={styles.earlier} onClick={() => (setAll(true), heading.current?.focus())}>
          Show all {messages.length} messages
        </button>
      )}
      {messages.length > 0 && (
        <ol className={styles.list}>
          {shown.map((m) => (
            <Entry
              key={m.id}
              message={m}
              busy={busy}
              answer={drafts.answers[m.id] ?? null}
              onAnswer={(text) => {
                if (text === null) keep(m.id);
                onAnswer(m.id, text);
              }}
              onResolve={(answer) => {
                keep(m.id);
                return run(() => api.resolveQuestion(m.id, answer));
              }}
              onDelete={async () => {
                if (await run(() => api.deleteMessage(m.id))) heading.current?.focus();
              }}
            />
          ))}
        </ol>
      )}
      {draft && (
        <Write
          key={draft.kind}
          name="message"
          label={draft.kind === "note" ? "Note" : "Question"}
          placeholder={PLACEHOLDER[itemId === null ? "project" : "item"][draft.kind]}
          text={draft.text}
          onText={(text) => onDraft({ ...draft, text })}
          submit={draft.kind === "note" ? "Add note" : "Ask"}
          busy={busy}
          onSubmit={() => void post(draft)}
          onCancel={() => {
            onDraft(null);
            focusOn(`[data-write="${draft.kind}"]`);
          }}
        />
      )}
      {itemId !== null && onItem.data && <Waiting wakes={onItem.data.wakes} busy={busy} onAllow={(wakes) => run(() => api.allowWakes(itemId, wakes))} />}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

const PLACEHOLDER = {
  item: { note: "What the next one on this card should know", question: "What do you want to know from the agent on this card?" },
  project: { note: "What everyone working on this project should know", question: "What do you want to know from the agents on this project?" },
};

/** Whether an agent may wait on the card for what others leave, and how often that may still wake one. */
function Waiting({ wakes, busy, onAllow }: { wakes: number | null; busy: boolean; onAllow: (wakes: number) => Promise<boolean> }) {
  const row = useRef<HTMLParagraphElement>(null);
  const asked = useRef(false);
  const allow = (n: number) => {
    asked.current = true;
    void onAllow(n);
  };
  // Once it is done, its button is another one, or was disabled meanwhile, and the focus with it.
  useEffect(() => {
    if (busy || !asked.current) return;
    asked.current = false;
    row.current?.querySelector("button")?.focus();
  }, [busy]);
  return (
    <p ref={row} className={styles.waiting} data-wakes={wakes ?? "off"}>
      <span>{wakesLine(wakes)}</span>
      {!wakes && (
        <button type="button" className="st-light-btn" disabled={busy} onClick={() => allow(DEFAULT_WAKES)}>
          {wakes === null ? "Allow" : "Allow more"}
        </button>
      )}
      {wakes !== null && (
        <button type="button" className="st-light-btn" disabled={busy} onClick={() => allow(0)}>
          Turn off
        </button>
      )}
    </p>
  );
}

const KIND = {
  note: { Icon: StickyNote, name: "Note" },
  handoff: { Icon: ArrowRightLeft, name: "Handoff" },
  question: { Icon: MessageCircleQuestion, name: "Question" },
} as const;

interface EntryProps {
  message: Message;
  busy: boolean;
  /** The answer being written, null when none is. */
  answer: string | null;
  onAnswer: (text: string | null) => void;
  onResolve: (answer: string | undefined) => Promise<boolean>;
  onDelete: () => void;
}

function Entry({ message, busy, answer, onAnswer, onResolve, onDelete }: EntryProps) {
  const { kind, question, handoff } = message;
  const { Icon, name } = KIND[kind];
  const open = question !== null && question.resolved === null;
  const row = useRef<HTMLLIElement>(null);
  /** Backs out of a form, to the button that opened it. */
  const back = (button: string) => setTimeout(() => row.current?.querySelector<HTMLElement>(`[data-act="${button}"]`)?.focus());
  const resolve = async (text: string | undefined) => {
    const done = await onResolve(text);
    if (done) onAnswer(null);
    // The button is gone, or was disabled meanwhile, and the focus with it: to the row, or the words that were refused.
    (done || text === undefined ? row.current : row.current?.querySelector<HTMLElement>("[data-draft]"))?.focus();
  };
  return (
    <li ref={row} tabIndex={-1} className={styles.message} data-message={label(message)} data-open={open || undefined} data-for={question?.to}>
      <div className={styles.head}>
        <Icon aria-hidden="true" />
        <strong>{name}</strong>
        {question && <span className={styles.state}>{open ? (question.to === "user" ? "for you, open" : "for an agent, open") : "resolved"}</span>}
        <span className={styles.meta}>
          {authorOf(message.author)} · <time dateTime={message.createdAt} title={new Date(message.createdAt).toLocaleString()}>{since(message.createdAt)}</time> · <code>{label(message)}</code>
        </span>
        <DeleteInPlace name={label(message)} title="Delete this message" busy={busy} onDelete={onDelete} />
      </div>
      {message.text !== null && <Words text={message.text} />}
      {handoff && (
        <dl className={styles.handoff}>
          <Part name="Done">
            <Words text={handoff.done} />
          </Part>
          <Part name="Left">
            <Words text={handoff.left} />
          </Part>
          {handoff.watchOut && (
            <Part name="Watch out">
              <Words text={handoff.watchOut} />
            </Part>
          )}
          {(handoff.branch || handoff.commit) && (
            <Part name="Where">
              {handoff.branch && <code>{handoff.branch}</code>} {handoff.commit && <code title={handoff.commit}>{handoff.commit.slice(0, 7)}</code>}
            </Part>
          )}
        </dl>
      )}
      {question?.resolved && (
        <div className={styles.answer}>
          <span className={styles.meta}>
            {question.resolved.answer ? "Answered" : "Resolved without an answer"} by {byWhom(question.resolved.author)} · {since(question.resolved.at)}
          </span>
          {question.resolved.answer && <Words text={question.resolved.answer} />}
        </div>
      )}
      {open && answer === null && (
        <div className={styles.actions}>
          <Button tone={question.to === "user" ? "primary" : "outline"} data-act="answer" disabled={busy} onClick={() => onAnswer("")}>
            Answer…
          </Button>
          <Button tone="quiet" disabled={busy} onClick={() => void resolve(undefined)}>
            Resolve without an answer
          </Button>
        </div>
      )}
      {/* Also when it was settled elsewhere meanwhile: sending it says so, and the words stay. */}
      {answer !== null && (
        <Write
          name="answer"
          label={`Answer to ${label(message)}`}
          placeholder="Your answer"
          text={answer}
          onText={onAnswer}
          submit="Answer"
          busy={busy}
          onSubmit={() => void resolve(answer)}
          onCancel={() => (onAnswer(null), open ? back("answer") : row.current?.focus())}
        />
      )}
    </li>
  );
}

interface DeleteProps {
  /** The key of what goes. */
  name: string;
  title: string;
  busy: boolean;
  onDelete: () => void;
}

/** A bin that asks once more in its place, at the end of a row. */
export function DeleteInPlace({ name, title, busy, onDelete }: DeleteProps) {
  const [deleting, setDeleting] = useState(false);
  const bin = useRef<HTMLButtonElement>(null);
  const cancel = () => {
    setDeleting(false);
    setTimeout(() => bin.current?.focus());
  };
  return deleting ? (
    <span
      className={styles.deleting}
      role="group"
      aria-label={`Delete ${name}`}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        // Backs out of the question, not of the card.
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }}
    >
      Delete it?
      <button type="button" autoFocus onClick={cancel}>
        Cancel
      </button>
      <button type="button" className="st-danger" disabled={busy} onClick={onDelete}>
        Delete
      </button>
    </span>
  ) : (
    <button ref={bin} type="button" className={styles.delete} aria-label={`Delete ${name}`} title={title} onClick={() => setDeleting(true)}>
      <Trash2 aria-hidden="true" />
    </button>
  );
}

export const Words = ({ text }: { text: string }) => <Markdown className={styles.words} source={text} breaks components={INERT} />;

const Part = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

interface WriteProps {
  /** What it writes, to find its field by. */
  name: "message" | "answer" | "reason";
  label: string;
  placeholder: string;
  text: string;
  onText: (text: string) => void;
  maxLength?: number;
  submit: string;
  busy: boolean;
  onSubmit: () => void;
  onCancel: () => void;
}

export function Write({ name, label, placeholder, text, onText, maxLength = 20_000, submit, busy, onSubmit, onCancel }: WriteProps) {
  const field = useRef<HTMLTextAreaElement>(null);
  // At the end of what was written already.
  useEffect(() => {
    field.current?.focus();
    field.current?.setSelectionRange(text.length, text.length);
  }, []);
  const ready = text.trim() !== "" && !busy;
  return (
    <form
      className={styles.write}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSubmit();
      }}
    >
      <textarea
        ref={field}
        data-draft={name}
        aria-label={label}
        placeholder={placeholder}
        rows={3}
        maxLength={maxLength}
        // What is being sent is what is shown: words typed meanwhile would go with the field.
        readOnly={busy}
        value={text}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            if (ready) onSubmit();
          } else if (e.key === "Escape" && text.trim() === "" && !busy) {
            // One with words in it is not thrown away by a key: Escape leaves the field, as elsewhere.
            e.preventDefault();
            onCancel();
          }
        }}
      />
      <div className={styles.actions}>
        <Button type="submit" tone="primary" disabled={!ready}>
          {submit}
        </Button>
        <Button type="button" tone="quiet" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
