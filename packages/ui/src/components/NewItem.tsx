import { useState } from "react";
import { useUnsaved } from "../settled";
import styles from "./NewItem.module.css";

interface Props {
  onCreate: (title: string) => void;
  onClose: () => void;
}

/** Inline title input at the top of the default column. Enter adds and stays open for the next one. */
export function NewItem({ onCreate, onClose }: Props) {
  const [title, setTitle] = useState("");
  useUnsaved(title.trim() !== "");
  return (
    <input
      autoFocus
      className={styles.input}
      placeholder="New item title"
      aria-label="New item title"
      value={title}
      onChange={(e) => setTitle(e.target.value)}
      onBlur={() => {
        if (!title.trim()) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === "Enter" && title.trim()) {
          e.preventDefault();
          onCreate(title.trim());
          setTitle("");
        }
      }}
    />
  );
}
