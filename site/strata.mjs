// The rock the landing page descends through: a cross-section of layers, pale at the surface and dark at the bottom,
// with commits from slate's own history set into it, newest on top. Drawn once per build, the same every time.
import { readFileSync } from "node:fs";

const W = 2400;
const H = 6000;
export const HORIZON = 300;

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
let seed = 42;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const between = (a, b) => a + rnd() * (b - a);

const RAMP = [
  [300, "#dfe9dc"], [700, "#efece1"], [1200, "#e0dccc"], [1700, "#cfd8c8"], [2100, "#a9c6b5"], [2400, "#5d917d"],
  [2700, "#23614f"], [3200, "#17513f"], [3800, "#173e35"], [4500, "#152f28"], [5200, "#15241f"], [6000, "#181d1b"],
];
const hex = (h) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
const at = (y) => {
  const i = Math.max(1, RAMP.findIndex(([d]) => d >= y));
  const [[a, ca], [b, cb]] = [RAMP[i - 1], RAMP[i] ?? RAMP.at(-1)];
  const t = Math.min(1, Math.max(0, (y - a) / (b - a || 1)));
  const [x, z] = [hex(ca), hex(cb)];
  return x.map((v, k) => Math.round(v + (z[k] - v) * t));
};
const rgb = (c, by = 0) => `rgb(${c.map((v) => Math.max(0, Math.min(255, Math.round(v + by)))).join(" ")})`;

// Two faults, where the ground broke and one side slipped.
const slip = (x, y) => (x > 1560 + y * 0.09 ? 58 : 0) - (x < 760 - y * 0.05 ? 36 : 0);
const wave = (amp) => {
  const p = [0, 1, 2, 3].map(() => between(0, 6.28));
  return (x) => amp * (Math.sin(x / 420 + p[0]) + 0.5 * Math.sin(x / 170 + p[1]) + 0.22 * Math.sin(x / 61 + p[2]) + 0.1 * Math.sin(x / 23 + p[3]));
};
const line = (y, f, from = 0, to = W) => {
  const pts = [];
  for (let x = from; x <= to; x += 24) pts.push(`${x} ${(y + f(x) + slip(x, y)).toFixed(1)}`);
  return `M${pts.join("L")}`;
};

// Text keeps one side's slip, so it runs smoothly across a fault.
const textLine = (y, f, from) => {
  const s = slip(from, y);
  return line(y, (x) => f(x) - slip(x, y) + s, from, W);
};

export function strataSvg() {
  const commits = JSON.parse(readFileSync(new URL("src/commits.json", import.meta.url), "utf8"));
  const out = [];
  const defs = [];
  let y = HORIZON;
  let n = 0;
  let c = 0;
  while (y < H) {
    const thick = between(70, 210);
    const f = n === 0 ? wave(9) : wave(between(10, 26));
    const color = at(y);
    out.push(`<path d="${line(y, f)}V${H}H0Z" fill="${rgb(color, between(-7, 7))}"/>`);
    out.push(`<path d="${line(y, f)}" fill="none" stroke="${rgb(color, y > 2200 ? 26 : -26)}" stroke-opacity=".55" stroke-width="1.4"/>`);
    for (let l = y + between(14, 26); l < y + thick - 10; l += between(12, 34)) {
      const from = Math.floor(between(0, 60)) * 24;
      out.push(`<path d="${line(l, f, from, Math.min(W, from + Math.floor(between(12, 60)) * 24))}" fill="none" stroke="${rgb(color, y > 2200 ? 20 : -20)}" stroke-opacity=".38" stroke-width="${between(0.7, 1.8).toFixed(1)}"/>`);
    }
    // A seam of amber, the board's "ready to check".
    if (n === 9 || n === 20) out.push(`<path d="${line(y + thick * 0.6, f, 0, W)}" fill="none" stroke="#bd7a24" stroke-width="5" stroke-opacity=".8"/>`);
    // Pebbles, and the board's status marks as fossils.
    for (let i = 0; i < 7; i++) {
      const x = between(0, W);
      const py = y + between(20, thick);
      out.push(`<ellipse cx="${x.toFixed(0)}" cy="${(py + f(x) + slip(x, y)).toFixed(0)}" rx="${between(3, 13).toFixed(1)}" ry="${between(2, 5).toFixed(1)}" fill="${rgb(color, y > 2200 ? 24 : -24)}" fill-opacity=".5"/>`);
    }
    if (n > 0) {
      const x = [1010, 1420, 1890, 560][n % 4] + between(-60, 60);
      const r = between(13, 30);
      const mark = ['<circle r="10" stroke-dasharray="3 3.3"/>', '<circle r="10"/><circle r="2"/>', '<circle r="10"/><path d="M0-6V0H4"/>', '<circle r="10"/><path d="m-4 0 3 3 5-6"/>'][n % 4];
      out.push(`<g transform="translate(${x.toFixed(0)} ${(y + thick * 0.55 + f(x) + slip(x, y)).toFixed(0)}) rotate(${between(-24, 24).toFixed(0)}) scale(${(r / 10).toFixed(2)})" fill="none" stroke="${rgb(color, y > 2200 ? 34 : -34)}" stroke-width="1.6" stroke-linecap="round" stroke-opacity=".6">${mark}</g>`);
    }
    for (let ty = y + 34; ty < y + thick - 12 && c < commits.length; ty += 84) {
      const [sha, date, text] = commits[c];
      const from = [42, 46, 40, 50][c % 4] * 24;
      defs.push(`<path id="c${c}" d="${textLine(ty, f, from)}"/>`);
      out.push(`<text class="fossil" fill="${rgb(color, y > 2200 ? 92 : -112)}"><textPath href="#c${c}">${esc(`${date}  ${sha}  ${text}`)}</textPath></text>`);
      c++;
    }
    y += thick;
    n++;
  }
  return `<svg class="rock" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><defs>${defs.join("")}</defs>${out.join("")}</svg>`;
}
