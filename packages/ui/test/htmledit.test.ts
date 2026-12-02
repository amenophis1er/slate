// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { GOOGLE_FONTS, STAMP, addGoogleFont, at, googleFontOf, googleFontValue, duplicate, editablePage, htmlLayers, isWholeDocument, parseHtml, pathOf, placeNear, reorder, rgbToHex, serializeHtml, setInlineHtml, setHidden, setStyle, setText, styleOf, textOf } from "../src/htmledit";

const CARD = `<div class="card"><h2 id="title">Top story</h2><p>Body <b>bold</b></p><button>Read</button></div><style>.card{padding:8px}</style><script>document.title="x"</script>`;

describe("an HTML frame's elements", () => {
  it("are addressed from <body>, listed in page order with their depth, scripts and styles left out", () => {
    const doc = parseHtml(CARD);
    expect(htmlLayers(doc).map((l) => [l.path, l.kind, l.depth, l.name])).toEqual([
      ["/0", "div", 0, "div.card"],
      ["/0/0", "h2", 1, "title"],
      ["/0/1", "p", 1, "p"],
      ["/0/1/0", "b", 2, "b “bold”"],
      ["/0/2", "button", 1, "button “Read”"],
    ]);
    const title = at(doc, "/0/0")!;
    expect(title.id).toBe("title");
    expect(pathOf(title)).toBe("/0/0");
    expect(at(doc, "/9")).toBeNull();
  });

  it("write back in the shape they came in: a fragment stays a fragment, a document a document", () => {
    const doc = parseHtml(CARD);
    setText(at(doc, "/0/0")!, "Breaking");
    expect(serializeHtml(doc, isWholeDocument(CARD))).toBe(CARD.replace("Top story", "Breaking"));
    const whole = `<!doctype html><html><head><title>T</title></head><body><main>Hi</main></body></html>`;
    expect(isWholeDocument(whole)).toBe(true);
    expect(isWholeDocument(CARD)).toBe(false);
    expect(serializeHtml(parseHtml(whole), true)).toBe(`<!doctype html>\n<html><head><title>T</title></head><body><main>Hi</main></body></html>`);
  });

  it("change their words only when they hold no elements, and their style inline", () => {
    const doc = parseHtml(CARD);
    const p = at(doc, "/0/1")!;
    expect(textOf(p)).toBeNull();
    expect(setText(p, "x")).toBe(false);
    const h2 = at(doc, "/0/0")!;
    setStyle(h2, "color", "#ff0000");
    setStyle(h2, "padding", "4px 8px");
    expect(styleOf(h2, "padding")).toBe("4px 8px");
    setStyle(h2, "color", "");
    setStyle(h2, "padding", "");
    expect(h2.hasAttribute("style")).toBe(false);
    setHidden(h2, true);
    expect(h2.getAttribute("style")).toBe("display: none;");
    setHidden(h2, false);
    expect(h2.hasAttribute("style")).toBe(false);
  });

  it("move among their siblings, and duplicate, returning where they went", () => {
    const doc = parseHtml(CARD);
    expect(reorder(at(doc, "/0/0")!, "later")).toBe("/0/1");
    expect(reorder(at(doc, "/0/1")!, "last")).toBe("/0/2");
    expect(placeNear(at(doc, "/0/2")!, at(doc, "/0/0")!, true)).toBe("/0/0");
    const copy = duplicate(at(doc, "/0/0")!);
    expect(copy).toBe("/0/1");
    expect(at(doc, "/0/1")!.hasAttribute("id")).toBe(false);
  });

  it("run in the editor stamped with their paths, with the editor's script last", () => {
    const page = editablePage(CARD);
    const doc = parseHtml(page);
    expect(doc.querySelector(`[${STAMP}="/0/1/0"]`)?.localName).toBe("b");
    expect(doc.querySelector(`style[${STAMP}]`)).toBeNull();
    expect(doc.body.lastElementChild?.localName).toBe("script");
    expect(doc.body.lastElementChild?.textContent).toContain("postMessage");
  });

  it("take a line edited in place with its inline tags, and nothing else", () => {
    const doc = parseHtml(`<h1>Lift<br><span>Any hour.</span></h1>`);
    const h1 = at(doc, "/0")!;
    setInlineHtml(h1, `Lift <b onclick="x()">harder</b>.<br><span data-slate-k="/0/1" contenteditable="true">Any time.</span><div>block</div><script>bad()</script><a href="javascript:x()">link</a>`);
    expect(h1.innerHTML).toBe(`Lift <b>harder</b>.<br><span>Any time.</span>blockbad()<a>link</a>`);
  });

  it("load a Google Font the page asks for, once", () => {
    const bebas = googleFontOf(`"Bebas Neue", Impact`)!;
    expect(bebas.family).toBe("Bebas Neue");
    expect(googleFontOf("Georgia, serif")).toBeNull();
    expect(googleFontValue(GOOGLE_FONTS.find((f) => f.family === "Inter")!)).toBe("'Inter', sans-serif");
    const doc = parseHtml(`<h1>Hi</h1>`);
    addGoogleFont(doc, bebas);
    addGoogleFont(doc, bebas);
    addGoogleFont(doc, googleFontOf("Inter")!);
    expect([...doc.head.querySelectorAll("link")].map((l) => l.getAttribute("href"))).toEqual([
      "https://fonts.googleapis.com/css2?family=Bebas+Neue&display=swap",
      "https://fonts.googleapis.com/css2?family=Inter:wght@300..900&display=swap",
    ]);
    expect(serializeHtml(doc, false)).toMatch(/^<link rel="stylesheet" href="https:\/\/fonts.googleapis.com\/css2\?family=Bebas\+Neue&amp;display=swap"><link /);
  });

  it("read colours for a colour field", () => {
    expect(rgbToHex("rgb(255, 0, 16)")).toBe("#ff0010");
    expect(rgbToHex("rgba(0, 0, 0, 0)")).toBeNull();
    expect(rgbToHex("#AbC")).toBe("#aabbcc");
    expect(rgbToHex("var(--x)")).toBeNull();
  });
});
