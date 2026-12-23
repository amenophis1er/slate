import { useLayoutEffect, useRef } from "react";
import { svgFile } from "../design";
import { FRAME_SANDBOX } from "../html";
import type { PrintData, PrintFrame } from "./data";
import { type Paper, landscape } from "./paper";
import { waitFor } from "./ready";

/** A small mark is set larger than it is, but not to fill the page. */
const MAX_SCALE = 2;

/** For a page that never finishes loading: it is printed as it is by then. */
const PAGE_MS = 10_000;
/** A page in the reader's own browser, in the sandbox it has on the board. It comes from an address of its own: written into this page, it would be held to this page's policy too, which runs no inline script. */
function LivePage({ frame, scale, of }: { frame: PrintFrame; scale: number; of: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(() => {
    waitFor(
      new Promise<void>((resolve) => {
        window.addEventListener("message", (e) => e.source === ref.current?.contentWindow && e.data === "ready to print" && resolve());
        setTimeout(resolve, PAGE_MS);
      }),
    );
  }, []);
  return <iframe ref={ref} title={frame.name} sandbox={FRAME_SANDBOX} referrerPolicy="no-referrer" src={`/pages/${of.replace("?", `/${encodeURIComponent(frame.id)}?`)}&print`} style={{ width: frame.width, height: frame.height, transform: `scale(${scale})` }} />;
}

/** The frame as a picture, which runs nothing and loads nothing; or, where slate has no browser, as a live page. */
function Shown({ frame, scale, of }: { frame: PrintFrame; scale: number; of: string }) {
  const size = { width: frame.width * scale, height: frame.height * scale };
  if (frame.problem) return <p className="empty">This page could not be drawn: {frame.problem}.</p>;
  const image = frame.image ?? (frame.kind === "svg" ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgFile(frame, frame.content))}` : null);
  if (image) return <img className="stage" src={image} alt={frame.name} style={size} />;
  return (
    <div className="stage" style={size}>
      <LivePage frame={frame} scale={scale} of={of} />
    </div>
  );
}

/** A board, one frame to a page, each page turned to suit its frame. */
export default function PrintDesign({ data, paper }: { data: PrintData; paper: Paper }) {
  const { note, frames } = data.design!;
  const of = `${encodeURIComponent(new URLSearchParams(location.search).get("artifact") ?? "")}?revision=${data.revision}`;
  if (frames.length === 0) return <main style={{ width: paper.width }}><h1 className="title">{data.title}</h1><p className="empty">This board has no frames yet.</p></main>;
  return (
    <main>
      {frames.map((frame, i) => {
        const sideways = frame.width > frame.height * 1.05;
        const room = sideways ? landscape(paper) : paper;
        const intro = i === 0 ? note : null;
        // What the words over the picture take: their lines are cut to this many.
        const head = 58 + (frame.note ? 34 : 0) + (intro ? 66 : 0);
        const scale = Math.min(MAX_SCALE, room.width / frame.width, (room.height - head) / frame.height);
        return (
          <section key={i} className="frame" data-sideways={sideways || undefined} style={{ width: room.width, height: room.height }}>
            <header style={{ height: head }}>
              <p className="facts">
                {data.title}
                {frame.section && `  ·  ${frame.section}`}
              </p>
              {intro && <p className="intro">{intro}</p>}
              <h1>
                <span className="name">{frame.name}</span>
                {frame.chosen && <span className="chosen">Chosen</span>}
                <span className="size">
                  {frame.width} × {frame.height}
                </span>
              </h1>
              {frame.note && <p className="note">{frame.note}</p>}
            </header>
            <Shown frame={frame} scale={scale} of={of} />
          </section>
        );
      })}
    </main>
  );
}
