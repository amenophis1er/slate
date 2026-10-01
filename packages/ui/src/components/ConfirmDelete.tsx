import { useState } from "react";
import styles from "./ConfirmDelete.module.css";

/** A danger text button that confirms inline: "Delete? Yes / No". */
export function ConfirmDelete({ label, onConfirm }: { label: string; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="btn btn-danger" onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <span className={styles.confirm}>
      Delete?
      <button type="button" className="btn btn-danger" onClick={onConfirm}>
        Yes
      </button>
      <button
        type="button"
        className="btn btn-link"
        autoFocus
        onClick={() => setAsking(false)}
      >
        No
      </button>
    </span>
  );
}
