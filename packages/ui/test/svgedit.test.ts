// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { fontImports, arrange, at, inheritedOf, layers, setText, textOf, paintOf, parseSvg, pathOf, placeBy, safeCopy, scaleAbout, serialize, setHidden, setName, setPaint, translate } from "../src/svgedit";

const DROP = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#FBF7F2"/><g id="mark"><path d="M0 0" fill="#2A1D17"/><circle cx="60" cy="78" r="11" style="fill:#E8572A;opacity:.9"/></g><text x="1" y="2">EMBER</text></svg>`;

describe("an SVG drawn in the page", () => {
  it("keeps drawing elements and drops script, handlers, foreignObject and anything that reaches out", () => {
    const hostile = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(1)">
      <script>alert(2)</script>
      <foreignObject><iframe src="https://x.dev"></iframe></foreignObject>
      <a href="javascript:alert(3)"><circle r="5"/></a>
      <rect width="9" height="9" onclick="alert(4)" fill="url(https://x.dev/p.svg#a)" style="fill:url(http://x.dev/t.png)"/>
      <use href="https://x.dev/sprite.svg#icon"/>
      <use xlink:href="#ok"/>
      <image href="https://x.dev/track.png"/>
      <image href="data:image/png;base64,AAAA"/>
      <style>@import url(https://x.dev/t.css); circle { fill: red }</style>
      <style>.ok { fill: url(#grad) }</style>
      <path id="ok" d="M0 0" fill="url(#grad)" data-x="javascript:void(0)"/>
    </svg>`;
    const svg = safeCopy(hostile)!;
    const html = svg.outerHTML;
    for (const gone of ["onload", "<script", "foreignObject", "iframe", "javascript:", "onclick", "https://x.dev", "@import", "<a "]) expect(html, gone).not.toContain(gone);
    expect(html).toContain('fill="url(#grad)"');
    expect(svg.querySelectorAll("use")).toHaveLength(2);
    expect(svg.querySelector("use")!.getAttribute("href")).toBeNull();
    expect(svg.querySelectorAll("image")[1]!.getAttribute("href")).toMatch(/^data:image\/png/);
    expect(svg.querySelectorAll("style")).toHaveLength(1);
    // Every element left is marked with its place in the original.
    expect(safeCopy(DROP)!.querySelector("circle")!.getAttribute("data-k")).toBe("/1/1");
    expect(safeCopy("not svg")).toBeNull();
  });

  it("lists its shapes as layers, and edits one where it is", () => {
    const doc = parseSvg(DROP)!;
    // Front first: the text, drawn last, leads.
    expect(layers(doc)).toEqual([
      { path: "/2", name: "text “EMBER”", kind: "text", depth: 0, hidden: false },
      { path: "/1", name: "mark", kind: "g", depth: 0, hidden: false },
      { path: "/1/1", name: "circle", kind: "circle", depth: 1, hidden: false },
      { path: "/1/0", name: "path", kind: "path", depth: 1, hidden: false },
      { path: "/0", name: "rect", kind: "rect", depth: 0, hidden: false },
    ]);
    const coal = at(doc, "/1/1")!;
    expect(paintOf(coal, "fill")).toBe("#E8572A");
    setPaint(coal, "fill", "#ff0000");
    expect(coal.getAttribute("style")).toBe("fill:#ff0000;opacity:.9");
    setPaint(coal, "stroke", "#000");
    expect(coal.getAttribute("stroke")).toBe("#000");
    translate(coal, 5, -3);
    translate(coal, 1, 1);
    expect(coal.getAttribute("transform")).toBe("translate(6 -2)");
    scaleAbout(at(doc, "/1/0")!, 1.1, 60, 78);
    expect(at(doc, "/1/0")!.getAttribute("transform")).toBe("translate(60 78) scale(1.1) translate(-60 -78)");
    const out = serialize(doc);
    expect(out).toContain('style="fill:#ff0000;opacity:.9"');
    expect(out).not.toContain("data-k");
  });

  it("arranges, names and hides shapes", () => {
    const doc = parseSvg(`<svg xmlns="http://www.w3.org/2000/svg"><defs/><rect id="a"/><circle id="b"/><path id="c"/><style>x{}</style></svg>`)!;
    const order = () => [...doc.documentElement.children].map((k) => k.getAttribute("id") ?? k.localName).join(" ");
    const a = doc.getElementById("a")!;
    expect(arrange(a, "front")).toBe("/3");
    expect(order()).toBe("defs b c a style");
    expect(arrange(a, "back")).toBe("/1");
    expect(order()).toBe("defs a b c style");
    arrange(a, "forward");
    expect(order()).toBe("defs b a c style");
    arrange(a, "backward");
    arrange(a, "backward");
    expect(order()).toBe("defs a b c style");
    // A drop in the list: in front of c, then behind b.
    expect(placeBy(a, doc.getElementById("c")!, true)).toBe("/3");
    expect(order()).toBe("defs b c a style");
    placeBy(a, doc.getElementById("b")!, false);
    expect(order()).toBe("defs a b c style");
    expect(pathOf(doc.getElementById("c")!)).toBe("/3");

    setName(a, " Left strap ");
    expect(layers(doc).find((l) => l.path === "/1")!.name).toBe("Left strap");
    setHidden(a, true);
    expect(layers(doc).find((l) => l.path === "/1")!.hidden).toBe(true);
    setHidden(a, false);
    expect(a.hasAttribute("display")).toBe(false);
    a.setAttribute("style", "fill:red;display:none");
    expect(layers(doc).find((l) => l.path === "/1")!.hidden).toBe(true);
    setHidden(a, false);
    expect(a.getAttribute("style")).toBe("fill:red");
  });

  it("reads and sets the words and fonts of a text", () => {
    const doc = parseSvg(`<svg xmlns="http://www.w3.org/2000/svg" font-family="Georgia"><text id="w" font-size="40">LEVAIN</text><text id="t"><tspan>baked</tspan></text><text id="m">a<tspan>b</tspan></text><rect id="r"/></svg>`)!;
    const w = doc.getElementById("w")!;
    expect(textOf(w)).toBe("LEVAIN");
    expect(setText(w, "Levain & co")).toBe(true);
    expect(serialize(doc)).toContain(">Levain &amp; co</text>");
    expect(textOf(doc.getElementById("t")!)).toBe("baked");
    setText(doc.getElementById("t")!, "at dawn");
    expect(serialize(doc)).toContain("<tspan>at dawn</tspan>");
    expect(textOf(doc.getElementById("m")!)).toBeNull();
    expect(setText(doc.getElementById("m")!, "x")).toBe(false);
    expect(textOf(doc.getElementById("r")!)).toBeNull();
    expect(paintOf(w, "font-size")).toBe("40");
    expect(inheritedOf(w, "font-family")).toBe("Georgia");
    setPaint(w, "letter-spacing", "4");
    expect(w.getAttribute("letter-spacing")).toBe("4");
  });

  it("lets a drawing import a Google Font only when allowed, and nothing else from outside", () => {
    const font = `<svg xmlns="http://www.w3.org/2000/svg"><style>@import url('https://fonts.googleapis.com/css2?family=Fraunces:wght@600');text{font-family:Fraunces,Georgia}</style><text>x</text></svg>`;
    const evil = `<svg xmlns="http://www.w3.org/2000/svg"><style>@import url('https://evil.example/x.css');</style><text>x</text></svg>`;
    const sneaky = `<svg xmlns="http://www.w3.org/2000/svg"><style>@import url('https://fonts.googleapis.com/css2?family=A');rect{fill:url(https://evil.example/p)}</style></svg>`;
    expect(safeCopy(font, true)!.querySelector("style")!.textContent).toContain("fonts.googleapis.com");
    expect(safeCopy(font, false)!.querySelector("style")).toBeNull();
    expect(safeCopy(evil, true)!.querySelector("style")).toBeNull();
    expect(safeCopy(sneaky, true)!.querySelector("style")).toBeNull();
    expect(fontImports(font)).toEqual(["https://fonts.googleapis.com/css2?family=Fraunces:wght@600"]);
    expect(fontImports(sneaky)).toEqual([]);
    expect(fontImports(evil)).toEqual([]);
  });
});

