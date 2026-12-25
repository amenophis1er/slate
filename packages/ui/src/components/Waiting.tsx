import { MessageCircleQuestion } from "lucide-react";
import { since } from "../home";
import { useQuestions } from "../queries";
import { authorOf } from "../thread";
import styles from "./Waiting.module.css";

interface Props {
  /** The workspace on show; null for every one. */
  workspaceId: string | null;
  onItem: (projectId: string, itemId: string) => void;
}

/** The open questions agents asked the user, the oldest first; nothing at all when there are none. */
export function Waiting({ workspaceId, onItem }: Props) {
  const { data } = useQuestions(workspaceId);
  if (!data || data.count === 0) return null;
  const { count, questions } = data;
  const more = count - questions.length;
  return (
    <section className={styles.waiting} aria-labelledby="waiting-h">
      <h2 id="waiting-h">
        Waiting for you <code>{count}</code>
      </h2>
      <ul>
        {questions.map((m) => (
          <li key={m.id}>
            <button type="button" title="Open the card to answer" onClick={() => onItem(m.project.id, m.item.id)}>
              <MessageCircleQuestion aria-hidden="true" />
              <span className={styles.main}>
                <span className={styles.text}>{m.text}</span>
                <small>
                  {m.item.key && <code>{m.item.key}</code>} {m.item.title} · {m.project.name} · {authorOf(m.author)} · {since(m.createdAt)}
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
