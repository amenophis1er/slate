import { ConnectAgent } from "./ConnectAgent";
import styles from "./FirstRun.module.css";
import { NewWorkspaceForm } from "./NewWorkspaceForm";
import { PageSurface } from "../vendor/strata";

/** Shown in place of Home until the first workspace exists: the directory page, with the two steps to fill it. */
export function FirstRun({ onCreated }: { onCreated: (id: string) => void }) {
  return (
    <PageSurface kind="directory">
      <div className="st-dir-heading">
        <div>
          <h1>Welcome to Slate</h1>
          <p>Two steps and your projects are on the board.</p>
        </div>
      </div>
      <ol className={styles.steps}>
        <li className={styles.step} aria-labelledby="first-run-workspace">
          <span className={styles.number} aria-hidden="true">
            1
          </span>
          <div className={styles.body}>
            <h2 id="first-run-workspace">Create a workspace</h2>
            <p>A workspace is a directory that holds your repositories. Scan it in settings to add them as projects.</p>
            <NewWorkspaceForm bare onCreated={onCreated} />
          </div>
        </li>
        <li className={styles.step} aria-labelledby="first-run-agent">
          <span className={styles.number} aria-hidden="true">
            2
          </span>
          <div className={styles.body}>
            <h2 id="first-run-agent">Connect an agent</h2>
            <p>Run this in a terminal. It finds Claude Code, Codex, Cursor and other agents on this machine, and asks before it adds slate to them.</p>
            <ConnectAgent />
          </div>
        </li>
      </ol>
    </PageSurface>
  );
}
