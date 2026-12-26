import { ArrowUpCircle, LoaderCircle, RefreshCw, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { releaseNotes, type useUpdate } from "../update";
import { Button } from "../vendor/strata";
import styles from "./UpdateNotice.module.css";

type Update = ReturnType<typeof useUpdate>;

function Steps({ steps }: { steps: string[] }) {
  return <pre className={styles.steps}>{steps.join("\n")}</pre>;
}

/**
 * What the page has to say about versions of slate: a newer one is out, it is being installed, that failed, or this page
 * is of another version than the server. At the foot of the sidebar; `floating`, over a page that has none, and then only
 * what is about that page.
 */
export function UpdateNotice({ update, floating = false }: { update: Update; floating?: boolean }) {
  const { news, busy, problem, steps, log } = update;
  /** Put away until the next version, in a page without a sidebar: what lies under it may be needed. */
  const [away, setAway] = useState<string | null>(null);
  const shown = news && !(floating && (news.kind === "available" || news.kind === "failed" || news.kind === "behind" || away === `${news.kind} ${news.version}`)) ? news : null;
  const dismiss = floating ? () => shown && setAway(`${shown.kind} ${shown.version}`) : update.dismiss;
  return (
    // Always there, so that a screen reader says what comes into it.
    <div role="status" className={floating ? styles.floating : styles.place}>
      {shown && (
        <div className={styles.notice} data-news={shown.kind}>
          <div className={styles.head}>
            {shown.kind === "available" && <ArrowUpCircle aria-hidden />}
            {shown.kind === "updating" && <LoaderCircle aria-hidden className={styles.turning} />}
            {shown.kind === "failed" && <TriangleAlert aria-hidden />}
            {(shown.kind === "stale" || shown.kind === "behind") && <RefreshCw aria-hidden />}
            <strong>
              {shown.kind === "available" && `Slate ${shown.version} is out`}
              {shown.kind === "updating" && (shown.late ? "Slate has not come back yet" : `Updating to ${shown.version}…`)}
              {shown.kind === "failed" && `${shown.version} was not installed`}
              {shown.kind === "stale" && `Slate is now ${shown.version}`}
              {shown.kind === "behind" && `Slate ${shown.version} is installed`}
            </strong>
            {(floating || shown.kind === "available" || shown.kind === "failed") && (
              <button type="button" className={styles.close} aria-label="Dismiss" title={shown.kind === "available" ? "Dismiss until the next version" : "Dismiss"} onClick={dismiss}>
                <X aria-hidden />
              </button>
            )}
          </div>
          {shown.kind === "updating" && !shown.late && <p>Your data is backed up first. Slate restarts on the way: what you edit in a card’s title, details or tags, or in an artifact, is saved when it is back. Wait with anything else.</p>}
          {shown.kind === "updating" && shown.late && (
            <p>
              In a terminal, <code>slate status</code> says whether it runs{log && <>, and what happened is in <code>{log}</code></>}.
            </p>
          )}
          {shown.kind === "failed" && (
            <>
              <p>Slate {shown.running} is running, with your data as it was.</p>
              <pre className={styles.steps}>{shown.error}</pre>
              {log && (
                <p>
                  More in <code>{log}</code>
                </p>
              )}
            </>
          )}
          {shown.kind === "stale" && <p>Reload this tab to use it.</p>}
          {shown.kind === "behind" && (
            <p>
              The version before is still running. In a terminal: <code>slate restart</code>
            </p>
          )}
          {steps && (shown.kind === "available" || shown.kind === "failed") && <Steps steps={steps} />}
          {problem && (
            <p role="alert" className={styles.problem}>
              {problem}
            </p>
          )}
          {shown.kind !== "updating" && shown.kind !== "behind" && (
            <div className={styles.actions}>
              {shown.kind === "stale" ? (
                <Button tone="primary" disabled={busy} onClick={() => void update.reload()}>
                  {busy ? "Saving…" : "Reload"}
                </Button>
              ) : (
                !steps && (
                  <Button tone="primary" disabled={busy} onClick={() => void update.install()}>
                    {busy ? "Starting…" : shown.kind === "failed" ? "Try again" : "Update"}
                  </Button>
                )
              )}
              {shown.kind === "available" && (
                <a href={releaseNotes(shown.version)} target="_blank" rel="noreferrer">
                  What’s new
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Beside the folded sidebar: that there is something to say, and the way to it. */
export function FoldedUpdate({ update, onOpen }: { update: Update; onOpen: () => void }) {
  const { news } = update;
  if (!news) return null;
  const label = { available: "A newer version of Slate is out", updating: "Slate is updating", failed: "The update was not installed", stale: "Slate was updated: this tab is to be reloaded", behind: "A newer version is installed: Slate is to be restarted" }[news.kind];
  return (
    <button type="button" className={styles.folded} aria-label={label} title={label} onClick={onOpen}>
      {news.kind === "stale" || news.kind === "behind" ? <RefreshCw aria-hidden /> : news.kind === "failed" ? <TriangleAlert aria-hidden /> : <ArrowUpCircle aria-hidden />}
    </button>
  );
}
