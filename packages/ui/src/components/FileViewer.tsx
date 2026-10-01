import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect } from "react";
import { ApiError, type Ref, api } from "../api";
import styles from "./FileViewer.module.css";
import { Markdown } from "./Markdown";

interface Props {
  itemId: string;
  fileRef: Ref;
  onClose: () => void;
}

/** Read-only view of a file ref, through the sandboxed ref content endpoint. */
export function FileViewer({ itemId, fileRef, onClose }: Props) {
  const content = useQuery({ queryKey: ["ref", fileRef.id], queryFn: () => api.refContent(itemId, fileRef.id) });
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
  let body = null;
  if (content.error) {
    const err = content.error;
    body = <p className="caption">{err instanceof ApiError && err.code === "too_large" ? "Larger than 256 KB. Not shown." : err.message}</p>;
  } else if (data?.state === "missing") body = <p className="caption">No file at {data.path}.</p>;
  else if (data?.state === "binary") body = <p className="caption">Binary file, {data.size} bytes. Not shown.</p>;
  else if (data?.state === "ok") {
    body = /\.(md|markdown)$/i.test(fileRef.target) ? <Markdown source={data.content} /> : <pre className={styles.source}>{data.content}</pre>;
  }

  return (
    <div className={styles.viewer} role="dialog" aria-label={fileRef.target}>
      <header className={styles.header}>
        <span className={`mono ${styles.path}`}>{fileRef.target}</span>
        {data && "size" in data && <span className={`mono-sm ${styles.size}`}>{data.size} B</span>}
        <button type="button" className="btn btn-ghost" aria-label="Close file" onClick={onClose}>
          <X size={16} strokeWidth={1.5} />
        </button>
      </header>
      <div className={styles.body}>{body}</div>
    </div>
  );
}
