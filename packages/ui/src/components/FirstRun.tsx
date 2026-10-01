import { ConnectAgent } from "./ConnectAgent";
import styles from "./FirstRun.module.css";
import { NewWorkspaceForm } from "./NewWorkspaceForm";

/** Shown in place of the board until the first workspace exists. */
export function FirstRun({ onCreated }: { onCreated: (id: string) => void }) {
  return (
    <div className={styles.firstRun}>
      <section className={styles.step} aria-labelledby="first-run-workspace">
        <div className="label">Step 1</div>
        <h2 id="first-run-workspace" className={styles.heading}>
          Create a workspace
        </h2>
        <p className={styles.body}>A workspace is a directory that holds your repositories. Scan it in settings to add them as projects.</p>
        <NewWorkspaceForm bare onCreated={onCreated} />
      </section>
      <section className={styles.step} aria-labelledby="first-run-agent">
        <div className="label">Step 2</div>
        <h2 id="first-run-agent" className={styles.heading}>
          Connect an agent
        </h2>
        <p className={styles.body}>Register roadboard with Claude Code at user scope, so agents can read and move items from any project.</p>
        <ConnectAgent />
      </section>
    </div>
  );
}
