import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, CircleCheck, CircleDashed, CircleDot } from "lucide-react";
import { type Dispatch, type SetStateAction, useRef, useState } from "react";
import { type Finding, type FindingState, type Review, api } from "../api";
import { since } from "../home";
import { keys, useReviews } from "../queries";
import { coverage, isOpen } from "../reviews";
import { authorOf, byWhom } from "../thread";
import { Button } from "../vendor/strata";
import styles from "./Reviews.module.css";
import { DeleteInPlace, type Drafts, Words, Write } from "./Thread";

const label = (r: Review) => r.key ?? r.id;

interface Props {
  itemId: string;
  projectId: string;
  drafts: Drafts;
  onDrafts: Dispatch<SetStateAction<Drafts>>;
}

/** The reviews of the item's work, oldest first: what each says, of which commit, and what became of its findings. Nothing without one. */
export function Reviews({ itemId, projectId, drafts, onDrafts }: Props) {
  const qc = useQueryClient();
  const reviews = useReviews(itemId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Reviews the user opened or closed; the others are open while there is something to do in them. */
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const [deleted, setDeleted] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const { data } = reviews;
  if (!data) {
    return reviews.error ? (
      <p className={styles.error} role="alert">
        The reviews did not load: {reviews.error.message} <Button onClick={() => void reviews.refetch()}>Try again</Button>
      </p>
    ) : null;
  }
  // The last one deleted here leaves its heading, which has the focus.
  if (data.reviews.length === 0 && !deleted) return null;

  const onReason = (key: string, text: string | null) =>
    onDrafts((d) => {
      const { [key]: _, ...reasons } = d.reasons;
      return { ...d, reasons: text === null ? reasons : { ...reasons, [key]: text } };
    });
  /** Whether it was done; what went wrong is said under the reviews. */
  const run = async (change: () => Promise<unknown>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await change();
      await Promise.all([qc.invalidateQueries({ queryKey: keys.item(itemId) }), qc.invalidateQueries({ queryKey: keys.board(projectId) })]);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const others = data.reviews.flatMap((r) => r.findings).filter((f) => f.state !== "duplicate");
  return (
    <section className={styles.reviews} aria-label="Reviews">
      <div className="st-item-heading">
        <h3 ref={heading} tabIndex={-1}>
          Reviews {data.reviews.length > 0 && <code>{data.reviews.length}</code>}
        </h3>
      </div>
      <p className={styles.coverage}>{data.reviews.length > 0 ? coverage(data) : "None left."}</p>
      <ol className={styles.list}>
        {data.reviews.map((review) => {
          const open = chosen[review.id] ?? isOpen(review, drafts.reasons);
          return (
            <Entry
              key={review.id}
              review={review}
              open={open}
              onOpen={(to) => setChosen((c) => ({ ...c, [review.id]: to }))}
              busy={busy}
              others={others}
              reasons={drafts.reasons}
              onReason={onReason}
              onSettle={(change) => {
                // It stays open, though nothing may be left to do in it.
                setChosen((c) => ({ ...c, [review.id]: true }));
                return run(() => api.settleFindings([change]));
              }}
              onDelete={async () => {
                setDeleted(true);
                if (await run(() => api.deleteReview(review.id))) heading.current?.focus();
              }}
            />
          );
        })}
      </ol>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

type Settle = { finding: string; state: FindingState; reason?: string; of?: string };

interface EntryProps {
  review: Review;
  open: boolean;
  onOpen: (open: boolean) => void;
  busy: boolean;
  /** The item's findings one of this review may repeat. */
  others: Finding[];
  reasons: Record<string, string>;
  onReason: (finding: string, text: string | null) => void;
  onSettle: (change: Settle) => Promise<boolean>;
  onDelete: () => void;
}

function Entry({ review, open, onOpen, busy, others, reasons, onReason, onSettle, onDelete }: EntryProps) {
  const { state, verdict, findings, author, commit, current, round, summary } = review;
  const left = findings.filter((f) => f.state === "open").length;
  const Icon = verdict === "clear" ? CircleCheck : verdict ? CircleDot : CircleDashed;
  const hasMore = summary !== null || findings.length > 0;
  // An agent's word, said as one: approving is the user's, by moving the item.
  const said = verdict === "clear" ? "says clear" : verdict ? "asks for changes" : state === "writing" ? "is reviewing" : "never filed";
  const head = (
    <>
      <Icon aria-hidden="true" />
      <strong>{authorOf(author)}</strong> {said}
      {left > 0 && <span className={styles.left}>{left} open</span>}
    </>
  );
  return (
    <li className={styles.review} data-review={label(review)} data-verdict={verdict ?? state} data-current={current || undefined}>
      <div className={styles.head}>
        {hasMore ? (
          <button type="button" className={styles.toggle} aria-expanded={open} onClick={() => onOpen(!open)}>
            <ChevronRight aria-hidden="true" className={styles.chevron} />
            {head}
          </button>
        ) : (
          <span className={styles.toggle}>{head}</span>
        )}
        <DeleteInPlace name={label(review)} title="Delete this review and its findings" busy={busy} onDelete={onDelete} />
      </div>
      <p className={styles.meta}>
        <code title={commit}>{commit.slice(0, 7)}</code> {current ? "latest commit" : <span className={styles.old}>out of date</span>} · round {round} ·{" "}
        <time dateTime={review.filedAt ?? review.createdAt} title={new Date(review.filedAt ?? review.createdAt).toLocaleString()}>
          {since(review.filedAt ?? review.createdAt)}
        </time>{" "}
        · <code>{label(review)}</code>
      </p>
      {open && summary && <Words text={summary} />}
      {open && findings.length > 0 && (
        <ul className={styles.findings}>
          {findings.map((f) => (
            <Row key={f.key} finding={f} busy={busy} others={others.filter((o) => o.key !== f.key)} reason={reasons[f.key] ?? null} onReason={(text) => onReason(f.key, text)} onSettle={onSettle} />
          ))}
        </ul>
      )}
    </li>
  );
}

interface RowProps {
  finding: Finding;
  busy: boolean;
  others: Finding[];
  /** Why it is declined, being written; null when it is not. */
  reason: string | null;
  onReason: (text: string | null) => void;
  onSettle: (change: Settle) => Promise<boolean>;
}

function Row({ finding, busy, others, reason, onReason, onSettle }: RowProps) {
  const { key, severity, file, line, text, state, settled } = finding;
  const row = useRef<HTMLLIElement>(null);
  /** The finding it is said to repeat, "" before one is chosen; null while that is not asked. */
  const [repeats, setRepeats] = useState<string | null>(null);
  const back = (button: string) => setTimeout(() => row.current?.querySelector<HTMLElement>(`[data-act="${button}"]`)?.focus());
  const settle = async (to: FindingState, more: Pick<Settle, "reason" | "of"> = {}) => {
    const done = await onSettle({ finding: key, state: to, ...more });
    if (done) {
      onReason(null);
      setRepeats(null);
    }
    // The button is gone, or was disabled meanwhile, and the focus with it: to the row, or the form that was refused.
    ((!done && row.current?.querySelector<HTMLElement>("[data-draft], select")) || row.current)?.focus();
  };
  const open = state === "open";
  return (
    <li ref={row} tabIndex={-1} className={styles.finding} data-finding={key} data-state={state}>
      <p className={styles.where}>
        <span className={styles.severity} data-severity={severity}>
          {severity}
        </span>
        {file && (
          <code>
            {file}
            {line !== null && `:${line}`}
          </code>
        )}
        <code className={styles.key}>{key}</code>
      </p>
      <Words text={text} />
      {settled && (
        <div className={styles.settled}>
          <span className={styles.meta}>
            {state === "fixed" ? "Fixed" : state === "declined" ? "Declined" : `Duplicate of ${settled.duplicateOf}`}
            {settled.commit && (
              <>
                {" "}
                in <code title={settled.commit}>{settled.commit.slice(0, 7)}</code>
              </>
            )}{" "}
            by {byWhom(settled.author)} · {since(settled.at)}
          </span>
          {settled.reason && <Words text={settled.reason} />}
        </div>
      )}
      {reason !== null ? (
        <Write
          name="reason"
          label={`Why ${key} is declined`}
          placeholder="Why it is declined"
          text={reason}
          onText={onReason}
          maxLength={5000}
          submit="Decline"
          busy={busy}
          onSubmit={() => void settle("declined", { reason })}
          onCancel={() => (onReason(null), open ? back("decline") : row.current?.focus())}
        />
      ) : repeats !== null && open ? (
        <div
          className={styles.actions}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            // Backs out of the choice, not of the card.
            e.preventDefault();
            e.stopPropagation();
            setRepeats(null);
            back("duplicate");
          }}
        >
          <select autoFocus aria-label={`The finding ${key} repeats`} value={repeats} onChange={(e) => !busy && setRepeats(e.target.value)}>
            <option value="" disabled>
              Which one does it repeat?
            </option>
            {others.map((o) => (
              <option key={o.key} value={o.key}>
                {o.key}: {o.text.split("\n")[0]!.slice(0, 70)}
              </option>
            ))}
          </select>
          <Button tone="primary" disabled={busy || repeats === ""} onClick={() => void settle("duplicate", { of: repeats })}>
            Duplicate
          </Button>
          <Button tone="quiet" disabled={busy} onClick={() => (setRepeats(null), back("duplicate"))}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className={styles.actions}>
          {open ? (
            <>
              <Button tone="outline" disabled={busy} onClick={() => void settle("fixed")}>
                Fixed
              </Button>
              <Button tone="quiet" data-act="decline" disabled={busy} onClick={() => onReason("")}>
                Decline…
              </Button>
              {others.length > 0 && (
                <Button tone="quiet" data-act="duplicate" disabled={busy} onClick={() => setRepeats("")}>
                  Duplicate of…
                </Button>
              )}
            </>
          ) : (
            <Button tone="quiet" disabled={busy} onClick={() => void settle("open")}>
              Reopen
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
