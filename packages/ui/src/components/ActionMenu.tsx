import { type LucideIcon, MoreHorizontal } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import styles from "./ActionMenu.module.css";
import { useDismiss } from "./Popover";

/** One entry of an ActionMenu: a button (`onSelect`) or a link (`href`, a download with `download`). */
export interface Action {
  label: string;
  icon: LucideIcon;
  onSelect?: () => void;
  href?: string;
  download?: boolean;
  /** Opens in a tab of its own. */
  external?: boolean;
  title?: string;
  disabled?: boolean;
  /** Shown apart at the end, in red, and asks before it acts. */
  danger?: boolean;
  /** Keeps the menu open after it acts (a Copy that says "Copied"). */
  stay?: boolean;
}

/**
 * The ⋯ button and its menu: what a bar has room for stays out, the rest is here. Arrow keys move between entries,
 * Home and End jump, Esc or a click outside closes. A danger entry asks "Delete? Yes / No" in place. `panel` is shown
 * under the button instead of the menu, for an entry that opens a form of its own (Move).
 */
export function ActionMenu({
  actions,
  label = "More actions",
  panel = null,
  className,
}: {
  actions: Action[];
  label?: string;
  panel?: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    setAsking(null);
  }, []);
  useDismiss(box, open, close);

  // The first entry takes the focus when the menu opens from the keyboard or a click, so arrows work at once.
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, [open]);

  const entries = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
  const onKey = (e: React.KeyboardEvent) => {
    const list = entries();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      list[(i + list.length) % list.length]?.focus();
    };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(list.length - 1);
    else if (e.key === "Tab") close();
  };

  const act = (a: Action) => {
    if (a.disabled) return;
    if (a.danger && asking !== a.label) return setAsking(a.label);
    a.onSelect?.();
    if (!a.stay) {
      close();
      button.current?.focus();
    }
  };

  const plain = actions.filter((a) => !a.danger);
  const danger = actions.filter((a) => a.danger);
  const entry = (a: Action) => {
    const Icon = a.icon;
    const body = (
      <>
        <Icon size={14} strokeWidth={1.5} aria-hidden="true" />
        <span>{a.label}</span>
      </>
    );
    const common = {
      role: "menuitem",
      className: `${styles.entry} ${a.danger ? styles.danger : ""}`,
      title: a.title,
      tabIndex: -1,
      "aria-disabled": a.disabled || undefined,
    };
    if (a.href && !a.disabled)
      return (
        <a
          key={a.label}
          {...common}
          href={a.href}
          download={a.download || undefined}
          {...(a.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          onClick={() => act(a)}
        >
          {body}
        </a>
      );
    if (a.danger && asking === a.label)
      return (
        <div key={a.label} className={styles.confirm} role="group" aria-label={`${a.label}?`}>
          <span>{a.label}?</span>
          <button type="button" role="menuitem" tabIndex={-1} className={`btn btn-danger ${styles.small}`} autoFocus onClick={() => act(a)}>
            Yes
          </button>
          <button type="button" role="menuitem" tabIndex={-1} className={`btn btn-link ${styles.small}`} onClick={() => setAsking(null)}>
            No
          </button>
        </div>
      );
    return (
      <button key={a.label} type="button" {...common} onClick={() => act(a)}>
        {body}
      </button>
    );
  };

  return (
    <div ref={box} className={styles.wrap}>
      <button
        ref={button}
        type="button"
        className={className ?? "btn"}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <MoreHorizontal size={16} strokeWidth={1.5} aria-hidden="true" />
      </button>
      {panel}
      {open && !panel && (
        <div ref={menu} className={styles.menu} role="menu" aria-label={label} onKeyDown={onKey}>
          {plain.map(entry)}
          {danger.length > 0 && plain.length > 0 && <div className={styles.rule} role="separator" />}
          {danger.map(entry)}
        </div>
      )}
    </div>
  );
}
