import "@fontsource-variable/atkinson-hyperlegible-next/wght.css";
import "@fontsource-variable/atkinson-hyperlegible-next/wght-italic.css";
import "@fontsource-variable/atkinson-hyperlegible-mono/wght.css";
import "./print.css";
import { Component, lazy, Suspense, useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { MARGIN, type Paper, paperFor } from "./paper";
import { everythingIn } from "./ready";
import { type PrintData, footer } from "./data";

/**
 * An artifact laid out for paper, at /print.html?artifact=<key>[&revision=n][&frames=chosen]. slate's browser makes
 * the PDF from this page; where there is none, the user's own prints it (`&print` opens its dialog).
 */
const doc = () => import("./PrintDoc");
const sheet = () => import("./PrintSheet");
const canvas = () => import("./PrintCanvas");
const design = () => import("./PrintDesign");

const LAYOUT = {
  markdown: { load: doc, View: lazy(doc) },
  sheet: { load: sheet, View: lazy(sheet) },
  canvas: { load: canvas, View: lazy(canvas) },
  design: { load: design, View: lazy(design) },
};

function setPage(data: PrintData, paper: Paper): void {
  const text = (s: string) => `"${s.replace(/["\\\n]/g, " ")}"`;
  const style = document.createElement("style");
  const foot = "font: 400 8pt 'Atkinson Hyperlegible Next Variable', sans-serif; color: #77736b; vertical-align: top; padding-top: 5mm;";
  // `sideways` is used by what is wider than it is high.
  style.textContent = `
@page { size: ${paper.name} portrait; margin: ${MARGIN.top}mm ${MARGIN.side}mm ${MARGIN.bottom}mm; @bottom-left { content: ${text(footer(data))}; ${foot} } @bottom-right { content: counter(page) " / " counter(pages); ${foot} } }
@page sideways { size: ${paper.name} landscape; }`;
  document.head.append(style);
}

function Ready({ children }: { children: React.ReactNode }) {
  useLayoutEffect(() => {
    void everythingIn().then(() => {
      if (document.documentElement.dataset.print) return;
      document.documentElement.dataset.print = "ready";
      if (new URLSearchParams(location.search).has("print")) window.print();
    }, failed);
  }, []);
  return children;
}

/** A layout that throws would leave an empty page: it fails instead. */
class Guard extends Component<{ children: React.ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  override componentDidCatch(err: unknown) {
    // Once React is done with the page.
    setTimeout(() => failed(err));
  }
  override render() {
    return this.state.broken ? null : this.props.children;
  }
}

async function run(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const of = new URLSearchParams([...q].filter(([k]) => k === "revision" || k === "frames"));
  const res = await fetch(`/api/artifacts/${encodeURIComponent(q.get("artifact") ?? "")}/print?${of}`);
  const body = (await res.json()) as PrintData & { error?: { message: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `the server answered ${res.status}`);
  const paper = paperFor(navigator.language);
  document.title = body.title;
  setPage(body, paper);
  const { load, View } = LAYOUT[body.kind];
  await load();
  // The fonts first: a table is measured with them.
  await Promise.all(["400 10pt", "650 10pt", "italic 400 10pt"].map((f) => document.fonts.load(`${f} 'Atkinson Hyperlegible Next Variable'`)));
  const root = createRoot(document.getElementById("root")!);
  flushSync(() =>
    root.render(
      <Guard>
        <Suspense>
          <Ready>
            <View data={body} paper={paper} />
          </Ready>
        </Suspense>
      </Guard>,
    ),
  );
}

/** Said on the page, which the maker of the PDF reads it from. */
function failed(err: unknown): void {
  document.body.textContent = err instanceof Error ? err.message : String(err);
  document.documentElement.dataset.print = "failed";
}

run().catch(failed);
