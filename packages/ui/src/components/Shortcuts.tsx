import styles from "./Settings.module.css";

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = MAC ? "⌘" : "Ctrl ";

const GROUPS: { label: string; keys: [string[], string][] }[] = [
  {
    label: "Everywhere",
    keys: [
      [[`${MOD}K`], "Command palette"],
      [["g", "h"], "Go home"],
      [["?"], "These shortcuts"],
      [["Esc"], "Close the open item, or let go of the selection"],
      [["m"], "Minimise the open item to the tray at the bottom"],
    ],
  },
  {
    label: "Board",
    keys: [
      [["n"], "New item"],
      [["/"], "Search"],
      [["j", "k"], "Next and previous card"],
      [["e"], "Open the card"],
      [["1–9"], "Move the card to that column"],
      [["b"], "Add a blocker to the card"],
    ],
  },
  {
    label: "Designs and pages",
    keys: [
      [[`${MOD}Z`], "Undo"],
      [[MAC ? "⇧⌘Z" : "Ctrl Y"], "Redo"],
      [["←", "→"], "Previous and next frame"],
      [["Arrows"], "Nudge the selected shape (Shift: by 10)"],
      [["Delete"], "Remove the selected shape or element"],
      [["Esc"], "Let go of the selection"],
    ],
  },
];

/** Every keyboard shortcut, by where it works. */
export function Shortcuts() {
  return (
    <>
      {GROUPS.map((g) => (
        <section key={g.label} className={styles.section} aria-label={g.label}>
          <h2 className={styles.heading}>{g.label}</h2>
          <dl className={styles.shortcuts}>
            {g.keys.map(([k, what]) => (
              <div key={what} className={styles.shortcut}>
                <dt>
                  {k.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </>
  );
}
