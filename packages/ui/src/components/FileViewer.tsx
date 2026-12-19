import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { ApiError, type Ref, api } from "../api";
import { fileTarget, inRange, rangeLabel } from "../refs";
import styles from "./FileViewer.module.css";
import { Markdown } from "./Markdown";

interface Props {
  itemId: string;
  fileRef: Ref;
  onClose: () => void;
}

/**
 * Read-only view of a file ref, through the sandboxed ref content endpoint. A ref with a line
 * range (`#L40-80`) shows the whole file as numbered source, scrolled to the range and highlighting it.
 */
export function FileViewer({ itemId, fileRef, onClose }: Props) {
  const { path, lines } = fileTarget(fileRef.target);
  const content = useQuery({ queryKey: ["ref", fileRef.id, "full"], queryFn: () => api.refContent(itemId, fileRef.id, true) });
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const data = content.data;
  // Opens on the range: its first line a little below the top, so the lines before it give context.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || !lines || data?.state !== "ok") return;
    const first = body.querySelector<HTMLElement>(`[data-line="${Math.min(lines.start, data.lines?.total ?? lines.start)}"]`);
    if (!first) return;
    body.scrollTop += first.getBoundingClientRect().top - body.getBoundingClientRect().top - body.clientHeight / 4;
  }, [data, lines?.start]);

  let body = null;
  if (content.error) {
    const err = content.error;
    body = <p className="caption">{err instanceof ApiError && err.code === "too_large" ? "Larger than 256 KB. Not shown." : err.message}</p>;
  } else if (data?.state === "missing") body = <p className="caption">No file at {data.path}.</p>;
  else if (data?.state === "binary") body = <p className="caption">Binary file, {data.size} bytes. Not shown.</p>;
  else if (data?.state === "ok") {
    if (lines) {
      const text = data.content.endsWith("\n") ? data.content.slice(0, -1) : data.content;
      body = (
        <pre className={`slate-island ${styles.source} ${styles.numbered}`}>
          {text.split("\n").map((line, i) => (
            <span key={i} data-line={i + 1} data-highlighted={inRange(lines, i + 1) || undefined} className={styles.line}>
              {line.replace(/\r$/, "") || " "}
            </span>
          ))}
        </pre>
      );
    } else body = /\.(md|markdown)$/i.test(path) ? <Markdown source={data.content} /> : <pre className={styles.source}>{data.content}</pre>;
  }

  return (
    <div className={styles.viewer} role="dialog" aria-label={fileRef.target}>
      <header className={styles.header}>
        <span className={`mono ${styles.path}`}>{path}</span>
        {lines && (
          <span className={`mono-sm ${styles.range}`} title={data?.state === "ok" && data.lines ? `${data.lines.total} lines in the file` : undefined}>
            {rangeLabel(lines)}
          </span>
        )}
        {data && "size" in data && <span className={`mono-sm ${styles.size}`}>{data.size} B</span>}
        <button type="button" className="btn btn-ghost" aria-label="Close file" onClick={onClose}>
          <X size={16} strokeWidth={1.5} />
        </button>
      </header>
      <div ref={bodyRef} className={styles.body}>
        {body}
      </div>
    </div>
  );
}
