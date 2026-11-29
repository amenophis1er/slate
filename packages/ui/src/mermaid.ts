/**
 * Mermaid, loaded on first use with a dynamic import so it stays out of the main bundle, and
 * themed from the design tokens: the computed custom properties of the root, so a theme change
 * re-renders with the other set.
 */
type Mermaid = (typeof import("mermaid"))["default"];

let loading: Promise<Mermaid> | null = null;
const load = () =>
  (loading ??= import("mermaid").then(
    (m) => m.default,
    (e: unknown) => {
      loading = null;
      throw e;
    },
  ));

function token(style: CSSStyleDeclaration, name: string): string {
  return style.getPropertyValue(`--${name}`).trim();
}

/** Mermaid's base theme with every colour taken from a token; no new grays. */
export function themeVariables(dark: boolean, style = getComputedStyle(document.documentElement)) {
  const t = (name: string) => token(style, name);
  return {
    darkMode: dark,
    background: t("bg-elevated"),
    fontFamily: t("font-sans"),
    fontSize: "13px",
    primaryColor: t("bg-elevated"),
    primaryBorderColor: t("border-strong"),
    primaryTextColor: t("fg"),
    secondaryColor: t("bg-subtle"),
    secondaryBorderColor: t("border"),
    secondaryTextColor: t("fg"),
    tertiaryColor: t("bg-subtle"),
    tertiaryBorderColor: t("border"),
    tertiaryTextColor: t("fg"),
    mainBkg: t("bg-elevated"),
    nodeBorder: t("border-strong"),
    nodeTextColor: t("fg"),
    textColor: t("fg"),
    titleColor: t("fg"),
    lineColor: t("fg-subtle"),
    edgeLabelBackground: t("bg-elevated"),
    clusterBkg: t("bg-subtle"),
    clusterBorder: t("border"),
    // Sequence diagrams.
    actorBkg: t("bg-subtle"),
    actorBorder: t("border-strong"),
    actorTextColor: t("fg"),
    actorLineColor: t("border-strong"),
    signalColor: t("fg-muted"),
    signalTextColor: t("fg"),
    labelBoxBkgColor: t("bg-subtle"),
    labelBoxBorderColor: t("border"),
    labelTextColor: t("fg"),
    loopTextColor: t("fg-muted"),
    noteBkgColor: t("accent-subtle"),
    noteBorderColor: t("accent"),
    noteTextColor: t("fg"),
    activationBkgColor: t("bg-subtle"),
    activationBorderColor: t("border-strong"),
    sequenceNumberColor: t("bg-elevated"),
  };
}

/** A drawn diagram: Mermaid's SVG and its natural size, from the viewBox (Mermaid writes a max-width, not a size). */
export interface Drawn {
  svg: string;
  width: number;
  height: number;
}

const cache = new Map<string, Drawn>();
let queue: Promise<unknown> = Promise.resolve();
let counter = 0;

/**
 * Draws `source` to SVG, one diagram at a time (Mermaid's state is shared), cached by theme and source.
 * `securityLevel: strict` keeps scripts and callbacks out; a `click` line with a URL still becomes a
 * link around its node, which the caller intercepts.
 */
export function drawDiagram(source: string, dark: boolean): Promise<Drawn> {
  const key = `${dark ? "d" : "l"}\n${source}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const run = queue.then(async () => {
    const mermaid = await load();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      look: "classic",
      theme: "base",
      themeVariables: themeVariables(dark),
      flowchart: { htmlLabels: true },
      suppressErrorRendering: true,
    });
    const id = `slate-mermaid-${++counter}`;
    try {
      const { svg } = await mermaid.render(id, source);
      const drawn = { svg, ...sizeOf(svg) };
      if (cache.size > 40) cache.delete(cache.keys().next().value as string);
      cache.set(key, drawn);
      return drawn;
    } finally {
      // What Mermaid leaves in the page while it measures, gone either way.
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

/** The SVG's own size, from its viewBox. */
export function sizeOf(svg: string): { width: number; height: number } {
  const box = /viewBox="\s*([-\d.e]+)[\s,]+([-\d.e]+)[\s,]+([\d.e]+)[\s,]+([\d.e]+)\s*"/.exec(svg);
  const width = box ? Number(box[3]) : 600;
  const height = box ? Number(box[4]) : 400;
  return { width: Number.isFinite(width) && width > 0 ? width : 600, height: Number.isFinite(height) && height > 0 ? height : 400 };
}

/** Why Mermaid could not draw it, in one line. */
export function diagramError(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  const line = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(" ");
  return line.slice(0, 300) || "The diagram could not be drawn.";
}
