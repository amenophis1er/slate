import { useState } from "react";
import { Button } from "../vendor/strata";
import styles from "./ConfirmDelete.module.css";

/** A danger button that confirms in place: "Delete? Yes / No", with No focused so Enter backs out. */
export function ConfirmDelete({ label, onConfirm }: { label: string; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button tone="danger" onClick={() => setAsking(true)}>
        {label}
      </Button>
    );
  }
  return (
    <span className={styles.confirm} role="group" aria-label={label}>
      Delete?
      <Button tone="danger" onClick={onConfirm}>
        Yes
      </Button>
      <Button tone="quiet" autoFocus onClick={() => setAsking(false)}>
        No
      </Button>
    </span>
  );
}
