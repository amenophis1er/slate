/**
 * Mermaid, loaded on first use with a dynamic import so it stays out of the main bundle, and
 * themed from the design tokens: the computed custom properties of the root, so a theme change
 * re-renders with the other set.
 */
type Mermaid = (typeof import("mermaid"))["default"];

let loading: Promise<Mermaid> | null = null;
const load = () => (loading ??= import("mermaid").then((m) => m.default));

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

let counter = 0;

/**
 * Renders `source` to SVG markup. `securityLevel: strict` keeps scripts and callbacks out; a
 * `click` line with a URL still becomes a link around its node, which the caller intercepts.
 */
export async function renderDiagram(source: string, dark: boolean): Promise<string> {
  const mermaid = await load();
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict", look: "classic", theme: "base", themeVariables: themeVariables(dark), flowchart: { htmlLabels: true } });
  const { svg } = await mermaid.render(`slate-mermaid-${++counter}`, source);
  return svg;
}
