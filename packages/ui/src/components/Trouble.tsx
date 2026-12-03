import { Component, type ReactNode } from "react";
import styles from "./Trouble.module.css";

/** A page that could not be drawn: what went wrong, and the ways out. Never a blank screen. */
export function Trouble({ title, detail, onRetry }: { title: string; detail?: string | null; onRetry?: () => void }) {
  return (
    <div className={styles.trouble} role="alert">
      <h2 className={styles.title}>{title}</h2>
      {detail && <pre className={`mono ${styles.detail}`}>{detail}</pre>}
      <div className={styles.actions}>
        {onRetry && (
          <button type="button" className="btn btn-primary" onClick={onRetry}>
            Try again
          </button>
        )}
        <button type="button" className="btn" onClick={() => location.reload()}>
          Reload the page
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => history.back()}>
          Go back
        </button>
      </div>
    </div>
  );
}

/** While something loads: a quiet line, so the page is never empty. */
export function Loading({ what }: { what: string }) {
  return (
    <p className={`caption ${styles.loading}`} role="status">
      Loading {what}…
    </p>
  );
}

/**
 * Catches an error drawing the page below it and shows it, instead of React unmounting everything (a white page that
 * only a reload brings back). It starts over when `resetKey` (the address) changes.
 */
export class ErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { error: Error | null; key: string }> {
  override state = { error: null as Error | null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(props: { resetKey: string }, state: { error: Error | null; key: string }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  override componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error("slate: the page could not be drawn", error, info.componentStack);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return <Trouble title="This page hit an error" detail={error.message || String(error)} onRetry={() => this.setState({ error: null })} />;
  }
}
