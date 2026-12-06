// Renders the LabTurns mark (assets/brand/labturns-mark.svg) into the raster
// icons Next.js serves from src/app: favicon.ico (16/32/48) and apple-icon.png.
// Run after changing the mark: node scripts/build-icons.mjs
import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const svg = await readFile(new URL("../assets/brand/labturns-mark.svg", import.meta.url));
const png = (size, opts = {}) => sharp(svg, { density: 72 * (size / 32) * 2 }).resize(size, size).flatten(opts.flatten ?? false).png().toBuffer();

// favicon.ico: an ICO container holding PNG images (supported by every current browser).
const sizes = [16, 32, 48];
const images = await Promise.all(sizes.map((s) => png(s)));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  header.writeUInt8(s, e); // width
  header.writeUInt8(s, e + 1); // height
  header.writeUInt8(0, e + 2); // palette
  header.writeUInt8(0, e + 3); // reserved
  header.writeUInt16LE(1, e + 4); // colour planes
  header.writeUInt16LE(32, e + 6); // bits per pixel
  header.writeUInt32LE(images[i].length, e + 8);
  header.writeUInt32LE(offset, e + 12);
  offset += images[i].length;
});
await writeFile(new URL("../src/app/favicon.ico", import.meta.url), Buffer.concat([header, ...images]));

// apple-icon.png: iOS rounds the corners itself, so fill the square edge to edge.
const fullBleed = Buffer.from(svg.toString().replace('rx="7"', 'rx="0"'));
await writeFile(new URL("../src/app/apple-icon.png", import.meta.url), await sharp(fullBleed, { density: 72 * (180 / 32) * 2 }).resize(180, 180).png().toBuffer());
// Manifest icons (Android / installable app).
for (const s of [192, 512]) {
  await writeFile(new URL(`../public/icon-${s}.png`, import.meta.url), await sharp(fullBleed, { density: 72 * (s / 32) * 2 }).resize(s, s).png().toBuffer());
}
console.log("icons written");
