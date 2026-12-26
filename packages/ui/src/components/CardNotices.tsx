import { useState } from "react";
import { type CardProblem, dismissProblem, useCardSaves } from "../cardSaves";
import { Button } from "../vendor/strata";
import styles from "./Drawer.module.css";

/** What became of changes to cards, whichever card is open: they wait for the server, or were not saved. */
export function CardNotices({ openId }: { openId: string | null }) {
  const { away, problems } = useCardSaves();
  return (
    <>
      {away && (
        <div className={styles.bar} role="alert">
          <span>slate is not answering. Your changes are kept here, and saved once it is back.</span>
        </div>
      )}
      {problems.map((p) => (
        <Problem key={p.n} problem={p} named={p.id !== openId} />
      ))}
    </>
  );
}

function Problem({ problem: { n, name, text, version }, named }: { problem: CardProblem; named: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={styles.bar} role="alert">
      <span>
        {named && name && `${name}: `}
        {text}
      </span>
      {version && <Button onClick={() => void navigator.clipboard?.writeText(version).then(() => setCopied(true), () => {})}>{copied ? "Copied" : "Copy your version"}</Button>}
      <Button onClick={() => dismissProblem(n)}>Dismiss</Button>
    </div>
  );
}
