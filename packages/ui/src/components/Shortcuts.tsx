import { Search } from "lucide-react";
import { useState } from "react";

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = MAC ? "⌘" : "Ctrl ";

const GROUPS: { label: string; keys: [string[], string][] }[] = [
  {
    label: "Everywhere",
    keys: [
      [[`${MOD}K`], "Command palette"],
      [["g", "h"], "Go home"],
      [["g", "1–9"], "Open that pinned project, on the same page"],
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

/** Every keyboard shortcut, by where it works, with a filter. */
export function Shortcuts() {
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase();
  const groups = GROUPS.map((g) => ({ ...g, keys: g.keys.filter(([k, what]) => !q || `${k.join(" ")} ${what}`.toLowerCase().includes(q)) })).filter((g) => g.keys.length > 0);
  return (
    <>
      <label className="st-key-filter">
        <Search aria-hidden />
        <input type="search" placeholder="Find a shortcut" aria-label="Find a shortcut" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </label>
      {groups.map((g) => (
        <div key={g.label} className="st-pref-group" role="region" aria-label={g.label}>
          <h2>{g.label}</h2>
          {g.keys.map(([k, what]) => (
            <div key={what} className="st-pref-line">
              {what}
              <span>
                {k.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </span>
            </div>
          ))}
        </div>
      ))}
      {groups.length === 0 && <p>No matching shortcuts.</p>}
    </>
  );
}
