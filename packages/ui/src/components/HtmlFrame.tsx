import { useMemo } from "react";
import { FRAME_SANDBOX, frameDocument } from "../html";
import styles from "./HtmlFrame.module.css";

/**
 * An HTML artifact, running in a frame that is cut off from slate: an origin of its own, no network, no storage. A new
 * revision replaces the page.
 */
export function HtmlFrame({ content, title }: { content: string; title: string }) {
  const doc = useMemo(() => frameDocument(content), [content]);
  return <iframe className={styles.frame} title={title} sandbox={FRAME_SANDBOX} referrerPolicy="no-referrer" srcDoc={doc} />;
}
