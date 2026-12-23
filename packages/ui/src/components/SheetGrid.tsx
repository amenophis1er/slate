import { Plus, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Sheet, SheetCell, SheetColumnType, SheetOp } from "../api";
import { cellFrom, cellText, follow, nextColumnName, pasteOps } from "../sheet";
import styles from "./SheetGrid.module.css";

const TYPES: { value: SheetColumnType; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "checkbox", label: "Checkbox" },
];
/** Rows drawn at once; a longer sheet says how many it leaves out. */
const MAX_ROWS = 2000;

interface Props {
  sheet: Sheet;
  /** An earlier revision, or a sheet that cannot be written: shown, not edited. */
  readOnly: boolean;
  /** Sends changes to cells, rows and columns. */
  onOps: (ops: SheetOp[]) => void;
  /** Asks that the sheet stays as it is on show, while a cell or a name is typed in it; false when that is over. */
  onHold: (hold: boolean) => void;
}

interface At {
  row: number;
  column: number;
}

/**
 * A sheet as a grid. One cell is active: arrows move it, Enter or typing edits it, Space ticks a checkbox, and a paste
 * of tab-separated text lands from it. A column's name is edited by a double click; the bar above acts on the active
 * cell's row and column.
 */
export function SheetGrid({ sheet, readOnly, onOps: send, onHold }: Props) {
  /** Set while the next sheet differs by what is done here, which sets the active cell itself. */
  const own = useRef(false);
  const onOps = (ops: SheetOp[]) => {
    own.current = true;
    send(ops);
  };
  const [active, setActive] = useState<At | null>(null);
  /** The cell being edited, and its text; `fresh` when typing started it, so the text replaces the cell's. */
  const [editing, setEditingState] = useState<(At & { text: string }) | null>(null);
  /** The same, readable at once: leaving the editor fires its blur while a commit is under way, which must not commit twice. */
  const editingNow = useRef<(At & { text: string }) | null>(null);
  const setEditing = (next: (At & { text: string }) | null) => {
    if (next) onHold(true);
    editingNow.current = next;
    setEditingState(next);
  };
  /** Set when the active cell should take the focus once it is drawn (a row or column just added). */
  const focusNext = useRef(false);
  const [renaming, setRenamingState] = useState<{ column: number; text: string } | null>(null);
  const setRenaming = (next: { column: number; text: string } | null) => {
    if (next) onHold(true);
    setRenamingState(next);
  };
  const hold = useRef(onHold);
  hold.current = onHold;
  const typing = editing !== null || renaming !== null;
  // Over once what was typed is on its way.
  useEffect(() => {
    if (!typing) hold.current(false);
  }, [typing]);
  useEffect(() => () => hold.current(false), []);
  const grid = useRef<HTMLTableElement>(null);
  /** The focus is in the grid, or was when its cell was taken out of the page, which tells nobody. */
  const focusWithin = useRef(false);
  /** With no cell active any more, the grid itself has the focus: what is typed next is not for the app's shortcuts. */
  const [focusKept, setFocusKept] = useState(false);
  useLayoutEffect(() => {
    if (focusKept) grid.current?.focus({ preventScroll: true });
  }, [focusKept]);
  const rows = sheet.rows.length > MAX_ROWS ? sheet.rows.slice(0, MAX_ROWS) : sheet.rows;
  const width = sheet.columns.length;

  // Rows an agent adds or removes take the active cell along with its row; one that is gone, or not certain, leaves none.
  const last = useRef(sheet);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = sheet;
    if (active && before !== sheet && !own.current) {
      const now = follow(before, sheet, active);
      if (now?.row !== active.row || now.column !== active.column) {
        setActive(now);
        const focused = document.activeElement;
        if (grid.current?.contains(focused) || (focusWithin.current && focused === document.body)) {
          // Left in the focus, the cell there now would be the active one again when the window comes back.
          if (now) focusNext.current = true;
          else setFocusKept(true);
        }
      }
    }
    own.current = false;
  });

  // The sheet may shrink under the active cell (a row removed here or by an agent).
  const at = active && active.row < rows.length && active.column < width ? active : null;
  const cellAt = (row: number, column: number) => grid.current?.querySelector<HTMLElement>(`[data-cell="${row}:${column}"]`);
  useEffect(() => {
    if (!at || editing || renaming || !(focusNext.current || grid.current?.contains(document.activeElement))) return;
    focusNext.current = false;
    cellAt(at.row, at.column)?.focus();
  }, [at?.row, at?.column, editing, renaming, rows.length, width]);

  /** Makes a cell the active one and focuses it now, so the next key typed goes to it. */
  const move = (row: number, column: number) => {
    if (rows.length === 0 || width === 0) return;
    const next = { row: Math.max(0, Math.min(rows.length - 1, row)), column: Math.max(0, Math.min(width - 1, column)) };
    setActive(next);
    cellAt(next.row, next.column)?.focus();
  };
  const set = (cell: At, value: SheetCell) => {
    if (sheet.rows[cell.row]?.[cell.column] !== value) onOps([{ op: "set", row: cell.row + 1, column: cell.column + 1, value }]);
  };
  const commit = (then?: "down" | "right" | "left") => {
    const current = editingNow.current;
    if (!current) return;
    const { row, column, text } = current;
    setEditing(null);
    set({ row, column }, cellFrom(text, sheet.columns[column]!.type));
    if (then === "down") move(row + 1, column);
    else if (then === "right") move(row, column + 1);
    else if (then === "left") move(row, column - 1);
    else move(row, column);
  };
  const edit = (cell: At, text?: string) => {
    if (readOnly) return;
    if (sheet.columns[cell.column]!.type === "checkbox" && typeof (sheet.rows[cell.row]![cell.column] ?? false) === "boolean" && text === undefined) {
      set(cell, !(sheet.rows[cell.row]![cell.column] ?? false));
      return;
    }
    setEditing({ ...cell, text: text ?? cellText(sheet.rows[cell.row]![cell.column]) });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing || renaming || !at || e.altKey) return;
    const { row, column } = at;
    const step: Record<string, At> = {
      ArrowUp: { row: row - 1, column },
      ArrowDown: { row: row + 1, column },
      ArrowLeft: { row, column: column - 1 },
      ArrowRight: { row, column: column + 1 },
      Home: { row, column: 0 },
      End: { row, column: width - 1 },
    };
    if (e.metaKey || e.ctrlKey) return;
    if (step[e.key]) {
      e.preventDefault();
      move(step[e.key]!.row, step[e.key]!.column);
    } else if (e.key === "Tab") {
      // Tab walks the row and leaves the grid at its ends.
      const next = column + (e.shiftKey ? -1 : 1);
      if (next < 0 || next >= width) return;
      e.preventDefault();
      move(row, next);
    } else if (readOnly) return;
    else if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault();
      edit(at);
    } else if (e.key === " " && sheet.columns[column]!.type === "checkbox") {
      e.preventDefault();
      edit(at);
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      set(at, null);
    } else if (e.key.length === 1) {
      e.preventDefault();
      edit(at, e.key);
    }
  };
  const onPaste = (e: React.ClipboardEvent) => {
    if (editing || renaming || readOnly || !at) return;
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const ops = pasteOps(sheet, text, at.row, at.column);
    if (ops.length > 0) onOps(ops);
  };

  const addRow = () => {
    onOps([{ op: at ? "insert" : "append", ...(at ? { at: at.row + 2 } : {}), rows: [[]] } as SheetOp]);
    focusNext.current = true;
    setActive({ row: at ? at.row + 1 : sheet.rows.length, column: at?.column ?? 0 });
  };
  const addColumn = () => {
    const name = nextColumnName(sheet);
    onOps([{ op: "add_column", name, type: "text", ...(at ? { at: at.column + 2 } : {}) }]);
    setRenaming({ column: at ? at.column + 1 : width, text: name });
  };
  const rename = () => {
    if (!renaming) return;
    const name = renaming.text.trim();
    const column = sheet.columns[renaming.column];
    const taken = sheet.columns.some((c, i) => i !== renaming.column && c.name.toLowerCase() === name.toLowerCase());
    if (column && name && !taken && name !== column.name) onOps([{ op: "rename_column", column: renaming.column + 1, name }]);
    setRenaming(null);
  };
  const column = at ? sheet.columns[at.column] : undefined;

  return (
    <div className={styles.sheet}>
      {!readOnly && (
        <div className={styles.tools} role="toolbar" aria-label="Sheet">
          <button type="button" className={`btn ${styles.tool}`} onClick={addRow} disabled={width === 0}>
            <Plus size={14} strokeWidth={1.5} aria-hidden="true" /> Row
          </button>
          <button type="button" className={`btn ${styles.tool}`} onClick={addColumn}>
            <Plus size={14} strokeWidth={1.5} aria-hidden="true" /> Column
          </button>
          {at && column && (
            <>
              <span className={styles.rule} aria-hidden="true" />
              <label className={styles.type}>
                <span>Type</span>
                <select className="input" aria-label={`Type of ${column.name}`} value={column.type} onChange={(e) => onOps([{ op: "rename_column", column: at.column + 1, type: e.target.value as SheetColumnType }])}>
                  {TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <span className={styles.grow} />
              <button
                type="button"
                className={`btn ${styles.tool}`}
                onClick={() => {
                  onOps([{ op: "remove_rows", rows: [at.row + 1] }]);
                  setActive(sheet.rows.length > 1 ? { row: Math.min(at.row, sheet.rows.length - 2), column: at.column } : null);
                }}
              >
                <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" /> Row {at.row + 1}
              </button>
              <button
                type="button"
                className={`btn ${styles.tool}`}
                onClick={() => {
                  onOps([{ op: "remove_column", column: at.column + 1 }]);
                  setActive(width > 1 ? { row: at.row, column: Math.min(at.column, width - 2) } : null);
                }}
              >
                <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" /> Column <span className={styles.columnName}>{column.name}</span>
              </button>
            </>
          )}
        </div>
      )}

      {width === 0 ? (
        <p className={styles.empty}>{readOnly ? "This sheet has no columns." : "This sheet has no columns yet. Add one to start."}</p>
      ) : (
        <div className={styles.scroll}>
          <table
            ref={grid}
            className={styles.grid}
            role="grid"
            aria-label="Sheet"
            aria-readonly={readOnly || undefined}
            aria-rowcount={rows.length + 1}
            aria-colcount={width}
            tabIndex={focusKept ? -1 : undefined}
            data-keys-own={focusKept || undefined}
            onFocus={(e) => {
              focusWithin.current = true;
              if (e.target !== e.currentTarget) setFocusKept(false);
            }}
            onBlur={(e) => {
              // It goes from cell to cell, and stays when it is the window that loses it.
              focusWithin.current = [e.relatedTarget, document.activeElement].some((el) => el !== null && e.currentTarget.contains(el));
              if (!focusWithin.current) setFocusKept(false);
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          >
            <thead>
              <tr>
                <th className={styles.corner} aria-hidden="true" />
                {sheet.columns.map((c, j) => (
                  <th key={j} scope="col" data-type={c.type} aria-selected={at?.column === j || undefined} title={readOnly ? undefined : "Double-click to rename"} onDoubleClick={() => !readOnly && setRenaming({ column: j, text: c.name })}>
                    {renaming?.column === j ? (
                      <input
                        className={styles.nameInput}
                        aria-label="Column name"
                        autoFocus
                        value={renaming.text}
                        maxLength={200}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => setRenaming({ column: j, text: e.target.value })}
                        onBlur={rename}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Enter") rename();
                          else if (e.key === "Escape") setRenaming(null);
                        }}
                      />
                    ) : (
                      c.name
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <th className={styles.number} scope="row" />
                  <td colSpan={width} className={styles.none}>
                    No rows yet.
                  </td>
                </tr>
              )}
              {rows.map((row, i) => (
                <tr key={i} aria-selected={at?.row === i || undefined}>
                  <th className={styles.number} scope="row">
                    {i + 1}
                  </th>
                  {sheet.columns.map((c, j) => {
                    const value = row[j] ?? null;
                    // In a checkbox column an empty cell is an unticked box: a new row can be ticked like any other.
                    const box = c.type === "checkbox" && (value === null || typeof value === "boolean");
                    const isActive = at?.row === i && at.column === j;
                    const isEditing = editing?.row === i && editing.column === j;
                    return (
                      <td
                        key={j}
                        role="gridcell"
                        data-cell={`${i}:${j}`}
                        data-type={typeof value === "number" ? "number" : box ? "checkbox" : "text"}
                        aria-selected={isActive || undefined}
                        tabIndex={isActive || (!at && i === 0 && j === 0) ? 0 : -1}
                        onFocus={() => !isActive && setActive({ row: i, column: j })}
                        onMouseDown={() => {
                          if (!isEditing) commit();
                          setActive({ row: i, column: j });
                        }}
                        onDoubleClick={() => !isEditing && c.type !== "checkbox" && edit({ row: i, column: j })}
                      >
                        {isEditing ? (
                          <textarea
                            className={styles.cellInput}
                            aria-label={`${c.name}, row ${i + 1}`}
                            autoFocus
                            rows={1}
                            value={editing.text}
                            onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
                            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                            onBlur={() => commit()}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === "Enter" && !e.shiftKey) {
                                e.preventDefault();
                                commit("down");
                              } else if (e.key === "Tab") {
                                e.preventDefault();
                                commit(e.shiftKey ? "left" : "right");
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                setEditing(null);
                                move(i, j);
                              }
                            }}
                          />
                        ) : box ? (
                          <input
                            type="checkbox"
                            tabIndex={-1}
                            aria-label={`${c.name}, row ${i + 1}`}
                            checked={value === true}
                            disabled={readOnly}
                            onChange={() => set({ row: i, column: j }, value !== true)}
                          />
                        ) : (
                          cellText(value)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {sheet.rows.length > MAX_ROWS && (
        <p className="caption">
          The first {MAX_ROWS} of {sheet.rows.length} rows are shown. Copy the table to see them all.
        </p>
      )}
    </div>
  );
}
