import { Flag } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import type { Board, MilestoneTouch, MilestoneTouchedComponent } from "../api";
import { summarize } from "../overview";
import { type TouchScope, heatStep, plural, scopeParam, touchKey } from "../touch";
import { InlineSelect } from "./InlineSelect";
import styles from "./TouchMap.module.css";

/** The milestone the touch map opens on: the current one, else the last named one with items, else every item. */
export function defaultScope(board: Board | undefined): TouchScope {
  if (!board) return undefined;
  const s = summarize(board);
  const named = s.milestones.filter((m) => m.name !== null && m.total > 0);
  return s.current?.name ?? named.at(-1)?.name ?? undefined;
}

interface Props {
  board: Board | undefined;
  scope: TouchScope;
  touch: MilestoneTouch | undefined;
  error: Error | null;
  /** The component to highlight (`kind:id`), from the drawer. */
  highlighted: string | null;
  onScope: (scope: TouchScope) => void;
}

function scopeName(scope: TouchScope): string {
  return scope === undefined ? "all milestones" : scope === null ? "No milestone" : scope;
}

/**
 * "Touched by milestone": the components the commits of a milestone's items changed, as a table whose
 * Items and Files cells step through the done blue by thirds of the busiest component. The number is
 * always written in the cell, so the shade is never the only reading.
 */
export function TouchMap({ board, scope, touch, error, highlighted, onScope }: Props) {
  const options = useMemo(() => {
    const milestones = board ? summarize(board).milestones : [];
    const flag = (name: string) => (
      <>
        <Flag size={13} strokeWidth={2} aria-hidden="true" className={styles.flag} />
        {name}
      </>
    );
    return [
      ...milestones.filter((m) => m.name !== null).map((m) => ({ value: scopeParam(m.name), label: m.name!, content: flag(m.name!) })),
      ...(milestones.some((m) => m.name === null) ? [{ value: scopeParam(null), label: "No milestone", content: <span className={styles.none}>No milestone</span> }] : []),
      { value: scopeParam(undefined), label: "All milestones" },
    ];
  }, [board]);
  const value = scopeParam(scope);
  // A milestone named only in the URL still shows as chosen.
  const all = options.some((o) => o.value === value) ? options : [{ value, label: scopeName(scope), content: <>{scopeName(scope)}</> }, ...options];

  return (
    <div className={styles.touch} data-touch="">
      <div className={styles.controls}>
        <InlineSelect
          label="Milestone"
          value={value}
          options={all}
          onChange={(v) => onScope(v === scopeParam(undefined) ? undefined : v === scopeParam(null) ? null : v)}
        />
        {touch && touch.items > 0 && (
          <span className="caption" data-touch-summary="">
            {plural(touch.items, "item")}, {plural(touch.commits, "commit")}, {plural(touch.components.length, "component")}
          </span>
        )}
      </div>
      {error && <p className="caption">{error.message}</p>}
      {touch && touch.model === null && <p className="caption">No architecture model. Run slate arch to write docs/architecture/facts.json.</p>}
      {touch && touch.model !== null && touch.components.length === 0 && (
        <p className="caption">{scope === undefined ? "No commits for this project's items yet." : `No commits for items in ${scopeName(scope)} yet.`}</p>
      )}
      {touch && touch.components.length > 0 && <HeatTable rows={touch.components} highlighted={highlighted} />}
      {touch && touch.components.length > 0 && (
        <p className={`caption ${styles.legend}`}>
          Darker is more, in thirds of the busiest component; Other is shaded on the same scale. A file counts once however many
          commits changed it.
          {touch.truncated && " Some commits changed more files than are read; their counts are partial."}
        </p>
      )}
    </div>
  );
}

function HeatTable({ rows, highlighted }: { rows: MilestoneTouchedComponent[]; highlighted: string | null }) {
  // Shades are relative to the busiest component: Other, often the biggest, would wash the components out.
  const scale = rows.some((r) => r.kind !== "other") ? rows.filter((r) => r.kind !== "other") : rows;
  const maxItems = Math.max(...scale.map((r) => r.items));
  const maxFiles = Math.max(...scale.map((r) => r.files));
  const target = useRef<HTMLTableRowElement>(null);
  useEffect(() => target.current?.scrollIntoView({ block: "nearest" }), [highlighted]);
  return (
    <div className={styles.scroll}>
      <table className={styles.heat}>
        <thead>
          <tr>
            <th scope="col">Component</th>
            <th scope="col" className={styles.num}>
              Items
            </th>
            <th scope="col" className={styles.num}>
              Files
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const key = touchKey(r);
            const selected = key === highlighted;
            return (
              <tr key={key} ref={selected ? target : undefined} data-component={key} aria-selected={selected || undefined} title={plural(r.commits, "commit")}>
                <th scope="row" className={`${styles.name} ${selected ? styles.selected : ""}`}>
                  {r.kind === "package" ? <span className="mono">{r.label}</span> : <span className={r.kind === "other" ? styles.other : undefined}>{r.label}</span>}
                </th>
                <td className={`mono ${styles.num} ${styles.cell}`} data-step={heatStep(r.items, maxItems)} data-items={r.items}>
                  {r.items}
                </td>
                <td className={`mono ${styles.num} ${styles.cell}`} data-step={heatStep(r.files, maxFiles)} data-files={r.files}>
                  {r.files}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
