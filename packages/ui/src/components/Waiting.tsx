import { MessageCircleQuestion } from "lucide-react";
import { since, waitingLine } from "../home";
import { useQuestions } from "../queries";
import { authorOf } from "../thread";
import styles from "./Waiting.module.css";

interface Props {
  /** Those of one workspace, or of one project, whose page this is on; without either, every one. */
  workspaceId?: string | undefined;
  projectId?: string;
  onItem: (projectId: string, itemId: string) => void;
  /** Where one asked on the project itself is answered. */
  onMessages: (projectId: string) => void;
}

/** The open questions agents asked the user, the oldest first; nothing at all when there are none. */
export function Waiting({ workspaceId, projectId, onItem, onMessages }: Props) {
  const { data } = useQuestions({ ...(workspaceId && { workspaceId }), ...(projectId && { projectId }) });
  if (!data || data.count === 0) return null;
  const { count, questions } = data;
  const more = count - questions.length;
  const Heading = projectId ? "h3" : "h2";
  return (
    <section className={`${styles.waiting} ${projectId ? `st-queue ${styles.queue}` : styles.top}`} aria-labelledby="waiting-h">
      <Heading id="waiting-h">
        Waiting for you <code>{count}</code>
      </Heading>
      <ul>
        {questions.map((m) => (
          <li key={m.id}>
            <button type="button" title={m.item ? "Open the card to answer" : "Open the project's messages to answer"} onClick={() => (m.item ? onItem(m.project.id, m.item.id) : onMessages(m.project.id))}>
              <MessageCircleQuestion aria-hidden="true" />
              <span className={styles.main}>
                <span className={styles.text}>{m.text}</span>
                <small>
                  {m.item ? (
                    <>
                      {m.item.key && <code>{m.item.key}</code>} {m.item.title} · {!projectId && `${m.project.name} · `}
                    </>
                  ) : (
                    `${projectId ? "On the project" : m.project.name} · `
                  )}
                  {authorOf(m.author)} · {since(m.createdAt)}
                </small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && <p>and {more} more</p>}
    </section>
  );
}

/** How many questions wait for the user, on a button whose label says it in words; nothing at zero. */
export function WaitingCount({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <code className={styles.count} data-waiting={count} aria-hidden="true">
      <MessageCircleQuestion />
      {count}
    </code>
  );
}

/** Beside the folded sidebar: how many questions wait, and the way Home, where they are. */
export function FoldedWaiting({ count, onOpen }: { count: number; onOpen: () => void }) {
  if (count === 0) return null;
  return (
    <button type="button" className={styles.folded} aria-label={waitingLine(count)} title={waitingLine(count)} onClick={onOpen}>
      <WaitingCount count={count} />
    </button>
  );
}
