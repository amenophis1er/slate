import { Check, ChevronDown, Layers3, Search } from "lucide-react";
import { ChoiceMenu } from "../vendor/strata";
import { PinButton } from "./Pins";
import styles from "./Pins.module.css";

interface Option {
  id: string;
  label: string;
  detail: string;
  selected: boolean;
  /** null: an archived one, which has no place in the list to be given. */
  pinned: boolean | null;
  select: () => void;
}

interface Props {
  name: string;
  caption: string;
  open: boolean;
  term: string;
  search: (term: string) => void;
  onToggle: () => void;
  options: Option[];
  onPin: (id: string, pinned: boolean) => void;
  onManage: () => void;
}

/** Strata's ProjectSwitcher (same markup and classes) with a pin beside each project, which its options have no place for. */
export function ProjectPicker({ name, caption, open, term, search, onToggle, options, onPin, onManage }: Props) {
  return (
    <div className="st-scope-picker">
      <button type="button" className="st-scope-trigger st-project-pick" title="Switch project" aria-expanded={open} onClick={onToggle}>
        <div>
          <small>{caption}</small>
          <strong>{name}</strong>
        </div>
        <ChevronDown aria-hidden="true" />
      </button>
      {open && (
        <ChoiceMenu label="project choices">
          <label>
            <Search aria-hidden="true" />
            <input autoFocus placeholder="Find a project" value={term} onChange={(e) => search(e.target.value)} onKeyDown={(e) => e.key === "Enter" && options[0]?.select()} />
          </label>
          {options.map((o) => (
            <div key={o.id} className={styles.option}>
              <button type="button" onClick={o.select}>
                {o.label}
                <code>{o.detail}</code>
                {o.selected && <Check aria-hidden="true" />}
              </button>
              {o.pinned !== null && <PinButton name={o.label} pinned={o.pinned} onPin={(pinned) => onPin(o.id, pinned)} />}
            </div>
          ))}
          {options.length === 0 && <p>No matches</p>}
          <button type="button" className="st-manage" onClick={onManage}>
            <Layers3 aria-hidden="true" />
            All projects
          </button>
        </ChoiceMenu>
      )}
    </div>
  );
}
