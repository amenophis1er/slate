import { useMemo } from "react";
import { FRAME_SANDBOX, frameDocument } from "../html";
import { useFrameNetwork } from "./FrameNetwork";
import styles from "./HtmlFrame.module.css";

/**
 * An HTML artifact, running in a frame that is cut off from slate: an origin of its own, no storage, and no network but the CDNs its project allows. A new
 * revision replaces the page.
 */
export function HtmlFrame({ content, title }: { content: string; title: string }) {
  const cdns = useFrameNetwork();
  const doc = useMemo(() => frameDocument(content, cdns), [content, cdns]);
  return <iframe className={styles.frame} title={title} sandbox={FRAME_SANDBOX} referrerPolicy="no-referrer" srcDoc={doc} />;
}
