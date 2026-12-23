import type { Sheet, SheetCell } from "@slate/core";
import { useLayoutEffect, useRef, useState } from "react";
import type { PrintData } from "./data";
import { type Paper, type TablePlan, landscape, planTable } from "./paper";

const shown = (value: SheetCell | undefined, type: string) => (value === null || value === undefined ? "" : type === "checkbox" ? (value ? "✓" : "") : String(value));

function Columns({ sheet, columns, zoom }: { sheet: Sheet; columns: number[]; zoom: number }) {
  return (
    <table className="sheet" style={{ zoom }}>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c} data-type={sheet.columns[c]!.type}>
              {sheet.columns[c]!.name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sheet.rows.map((row, i) => (
          <tr key={i}>
            {columns.map((c) => (
              <td key={c} data-type={sheet.columns[c]!.type} data-lead={(c === 0 && columns.length > 1) || undefined}>
                {shown(row[c], sheet.columns[c]!.type)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A sheet as a table whose head is on every page: on its side when it is wide, in parts when it is wider still. */
export default function PrintSheet({ data, paper }: { data: PrintData; paper: Paper }) {
  const sheet = data.sheet!;
  const all = sheet.columns.map((_, i) => i);
  const probe = useRef<HTMLDivElement>(null);
  const [plan, setPlan] = useState<TablePlan | null>(null);
  // Drawn once at its own size, to see how wide its columns are.
  useLayoutEffect(() => {
    if (probe.current) setPlan(planTable([...probe.current.querySelectorAll("th")].map((th) => th.getBoundingClientRect().width), paper));
  }, []);
  if (all.length === 0) return <main className="sheetPages"><h1 className="title">{data.title}</h1><p className="empty">This sheet has no columns yet.</p></main>;
  if (!plan)
    return (
      <div ref={probe} style={{ position: "absolute", width: "max-content" }}>
        <Columns sheet={sheet} columns={all} zoom={1} />
      </div>
    );
  const width = plan.landscape ? landscape(paper).width : paper.width;
  const count = sheet.rows.length === 1 ? "1 row" : `${sheet.rows.length} rows`;
  return (
    <main className="sheetPages" data-sideways={plan.landscape || undefined} style={{ width }}>
      <h1 className="title">{data.title}</h1>
      {plan.parts.map((columns, i) => (
        <section key={i}>
          <p className="facts">
            {count}
            {plan.parts.length > 1 && `  ·  part ${i + 1} of ${plan.parts.length}: ${sheet.columns[columns[i > 0 && columns[0] === 0 ? 1 : 0]!]!.name} to ${sheet.columns[columns.at(-1)!]!.name}`}
          </p>
          <Columns sheet={sheet} columns={columns} zoom={plan.zoom} />
        </section>
      ))}
    </main>
  );
}
