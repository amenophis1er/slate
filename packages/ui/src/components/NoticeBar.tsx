import { TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { movedOn, moveBack } from "../board";
import { say, useNotice, type Notice } from "../notice";
import { useBoard, useMoveItem } from "../queries";
import { Button } from "../vendor/strata";
import styles from "./NoticeBar.module.css";

const SHOWN_MS = 10_000;

/**
 * What the page says about a move just made, at the foot of the window. An open item keeps the focus to itself, so it is
 * drawn in there then. It leaves by itself, but not from under the pointer or the focus.
 */
export function NoticeBar({ openId, onOpen }: { openId: string | null; onOpen: (itemId: string) => void }) {
  const notice = useNotice();
  const [held, setHeld] = useState(false);
  const board = useBoard(notice?.undo?.projectId ?? null).data;
  const move = useMoveItem();
  useEffect(() => {
    if (!notice || held) return;
    const t = setTimeout(() => say(null), SHOWN_MS);
    return () => clearTimeout(t);
  }, [notice, held]);
  // Gone with the button that was under the pointer, or replaced by another, it is held no longer.
  useEffect(() => setHeld(false), [notice]);
  // Moved again since, by anyone, or gone: there is nothing left to say, nor to undo.
  const over = !!notice?.undo && !!board && movedOn(board, notice.itemId, notice.undo);
  useEffect(() => {
    if (over) say(null);
  }, [over]);
  /** Puts the item back where it was before the move, unless someone moved it and this page has not heard of it yet. */
  const undo = ({ itemId, undo }: Notice) => {
    say(null);
    if (!undo) return;
    move
      .mutateAsync({ id: itemId, projectId: undo.projectId, from: undo.to, ...moveBack(board, undo.from) })
      // Said even when an item is opened or closed meanwhile, and this bar is gone.
      .catch((e: Error) => say({ text: `It was not put back: ${e.message}`, itemId }));
  };
  return (
    // Always there, so that a screen reader says what comes into it.
    <div className={styles.place} role="status">
      {notice && !over && (
        <div key={notice.itemId} className={styles.notice} onPointerEnter={() => setHeld(true)} onPointerLeave={(e) => setHeld(e.currentTarget.contains(document.activeElement))} onFocus={() => setHeld(true)} onBlur={(e) => setHeld(e.currentTarget.matches(":hover"))}>
          <TriangleAlert aria-hidden="true" />
          <span>{notice.text}</span>
          {notice.itemId !== openId && (
            <Button
              className={styles.button}
              onClick={() => {
                onOpen(notice.itemId);
                say(null);
              }}
            >
              Open
            </Button>
          )}
          {notice.undo && (
            <Button className={styles.button} onClick={() => undo(notice)}>
              Undo
            </Button>
          )}
          <button type="button" className={styles.close} aria-label="Dismiss" onClick={() => say(null)}>
            <X aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
