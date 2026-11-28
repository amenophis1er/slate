// Renders the PNG and ICO icons in public/ from public/favicon.svg. Run after changing the logo:
// node scripts/icons.mjs (needs Playwright's Chromium, as the e2e tests do).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const pub = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public");
const svg = readFileSync(path.join(pub, "favicon.svg"), "utf8");
// Home-screen icons are masked by the platform, so they get a square tile without rounded corners.
const square = svg.replace(/ rx="8"/, "");
// A maskable icon keeps its drawing inside the central 80% safe zone.
const maskable = square.replace(/(<rect[^>]*\/>)(.*)(<\/svg>)/s, '$1<g transform="translate(3.2 3.2) scale(.8)">$2</g>$3');

const browser = await chromium.launch();
const page = await browser.newPage();
async function png(source, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${source}`);
  return page.screenshot({ omitBackground: true });
}

writeFileSync(path.join(pub, "apple-touch-icon.png"), await png(square, 180));
writeFileSync(path.join(pub, "icon-192.png"), await png(svg, 192));
writeFileSync(path.join(pub, "icon-512.png"), await png(svg, 512));
writeFileSync(path.join(pub, "icon-maskable-512.png"), await png(maskable, 512));

// favicon.ico for clients that ask for it by name: 32px and 16px PNGs in an ICO container.
const images = [await png(svg, 32), await png(svg, 16)];
const header = Buffer.alloc(6 + 16 * images.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);
let offset = header.length;
images.forEach((data, i) => {
  const size = i === 0 ? 32 : 16;
  const at = 6 + 16 * i;
  header.writeUInt8(size, at);
  header.writeUInt8(size, at + 1);
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(data.length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += data.length;
});
writeFileSync(path.join(pub, "favicon.ico"), Buffer.concat([header, ...images]));

await browser.close();
