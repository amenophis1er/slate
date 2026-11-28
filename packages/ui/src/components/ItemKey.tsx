import { useState } from "react";
import styles from "./ItemKey.module.css";

/** An item's key (SLT-42) in mono; a click copies it, without opening or dragging what it sits on. */
export function ItemKey({ value, className = "" }: { value: string | null; className?: string }) {
  const [copied, setCopied] = useState(false);
  if (!value) return null;
  return (
    <button
      type="button"
      className={`${styles.key} ${className}`}
      title={copied ? "Copied" : `Copy ${value}`}
      aria-label={`Copy key ${value}`}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
    >
      {copied ? "Copied" : value}
    </button>
  );
}
