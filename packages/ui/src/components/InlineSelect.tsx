import { Check, ChevronDown } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import styles from "./InlineSelect.module.css";
import { MenuItem, PopoverPanel, useDismiss } from "./Popover";

export interface Option<V extends string | number | null> {
  value: V;
  label: string;
  content?: ReactNode;
}

interface Props<V extends string | number | null> {
  label: string;
  value: V;
  options: Option<V>[];
  onChange: (value: V) => void;
  /** When given, the menu has a text field; Enter on text matching no option creates it. */
  onCreate?: (text: string) => void;
  createPlaceholder?: string;
  /** Always outlined and full width, for a labelled field rather than a value in running text. */
  field?: boolean;
}

/** A value that reads as text with a chevron; it gains a border on hover and opens a menu. */
export function InlineSelect<V extends string | number | null>({ label, value, options, onChange, onCreate, createPlaceholder, field = false }: Props<V>) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    setText("");
  };
  useDismiss(root, open, () => {
    close();
    trigger.current?.focus();
  });

  const shown = text ? options.filter((o) => o.label.toLowerCase().includes(text.toLowerCase())) : options;
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, shown.findIndex((o) => o.value === value)));
    (menu.current?.querySelector("input") ?? menu.current)?.focus();
  }, [open]);

  const choose = (option: Option<V> | undefined) => {
    if (!option) return;
    close();
    trigger.current?.focus();
    if (option.value !== value) onChange(option.value);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, shown.length - 1));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
    else if (e.key === "Enter") {
      const exact = shown.find((o) => o.label.toLowerCase() === text.trim().toLowerCase());
      if (onCreate && text.trim() && !exact) {
        close();
        onCreate(text.trim());
      } else choose(exact ?? shown[active]);
    } else return;
    e.preventDefault();
  };

  return (
    <div ref={root} className={`${styles.root} ${field ? styles.fieldRoot : ""}`}>
      <button
        ref={trigger}
        type="button"
        className={`${styles.trigger} ${field ? styles.field : ""}`}
        aria-label={`${label}: ${current?.label ?? ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {current?.content ?? current?.label}
        <ChevronDown size={12} strokeWidth={1.5} />
      </button>
      {open && (
        <PopoverPanel>
          <div ref={menu} role="listbox" aria-label={label} tabIndex={-1} className={styles.menu} onKeyDown={onKeyDown}>
            {onCreate && (
              <input
                className={`input ${styles.filter}`}
                placeholder={createPlaceholder}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setActive(0);
                }}
              />
            )}
            {shown.map((o, i) => (
              <MenuItem key={String(o.value)} active={i === active} selected={o.value === value} onHover={() => setActive(i)} onSelect={() => choose(o)}>
                <span className={styles.option}>{o.content ?? o.label}</span>
                <span className={styles.check}>{o.value === value && <Check size={14} strokeWidth={1.5} />}</span>
              </MenuItem>
            ))}
            {onCreate && text.trim() && !shown.some((o) => o.label.toLowerCase() === text.trim().toLowerCase()) && (
              <div className={`caption ${styles.hint}`}>Enter to add “{text.trim()}”</div>
            )}
          </div>
        </PopoverPanel>
      )}
    </div>
  );
}
