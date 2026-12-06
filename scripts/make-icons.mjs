// Draws Bus Life's icon (the front of a bus on deep green) as PNGs, with no image libraries. The same shapes are in
// android-app/android/app/src/main/res/drawable/ic_launcher_foreground.xml for the adaptive icon.
//   node scripts/make-icons.mjs
// Writes icon-192.png, icon-512.png, icon-maskable-512.png, the F-Droid icon and the Android launcher PNGs.
import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const clamp = (v) => Math.max(0, Math.min(1, v));

// Signed distance to a rounded box (centre cx,cy, half sizes hw,hh, corner r), in the 108-unit adaptive icon grid.
function box(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r), qy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
const circle = (px, py, cx, cy, r) => Math.hypot(px - cx, py - cy) - r;
const BG_TOP = [22, 92, 78], BG_BOTTOM = [10, 38, 34];
const BODY = [255, 196, 61], GLASS = [30, 48, 72], LIGHT = [240, 244, 248], DARK = [24, 30, 38];

// u, v in 0..1 across the picture. `view` is how many grid units the picture spans (smaller zooms in).
function art(u, v, { view = 76, round = false, bg = true } = {}) {
  const x = 54 + (u - 0.5) * view, y = 54 + (v - 0.5) * view;
  const px = view / 108 / 2.2 * (108 / 512) * 8; // about one pixel, for soft edges
  const cover = (d) => clamp(0.5 - d / Math.max(px, 0.15));
  let col = bg ? mix(BG_TOP, BG_BOTTOM, clamp(v * 0.9)) : [0, 0, 0];
  let alpha = bg ? 1 : 0;
  const paint = (c, t) => { if (t > 0) { col = mix(col, c, t); alpha = Math.max(alpha, t); } };
  paint(DARK, cover(box(x, y, 41, 81, 4, 4, 1.5)));        // wheels
  paint(DARK, cover(box(x, y, 67, 81, 4, 4, 1.5)));
  paint(BODY, cover(box(x, y, 54, 53, 22, 27, 6)));        // the bus
  paint(LIGHT, cover(box(x, y, 54, 31, 12, 2.5, 1)));      // destination sign
  paint(GLASS, cover(box(x, y, 54, 45, 17, 9, 3)));        // windscreen
  paint(LIGHT, cover(circle(x, y, 42, 66, 3.5)));          // headlights
  paint(LIGHT, cover(circle(x, y, 66, 66, 3.5)));
  paint(DARK, cover(box(x, y, 54, 75, 20, 2, 1)));         // bumper
  if (round) alpha *= clamp(0.5 - (Math.hypot(u - 0.5, v - 0.5) - 0.5) * 300);
  return [...col, Math.round(alpha * 255)];
}

function write(path, size, opts) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, png(size, (x, y) => art((x + 0.5) / size, (y + 0.5) / size, opts)));
}

write(join(root, "icon-192.png"), 192, {});
write(join(root, "icon-512.png"), 512, {});
write(join(root, "icon-maskable-512.png"), 512, { view: 100 });
write(join(root, "fastlane/metadata/android/en-US/images/icon.png"), 512, {});
const res = join(root, "android-app/android/app/src/main/res");
for (const [dpi, size] of [["mdpi", 48], ["hdpi", 72], ["xhdpi", 96], ["xxhdpi", 144], ["xxxhdpi", 192]]) {
  write(join(res, `mipmap-${dpi}/ic_launcher.png`), size, { view: 84 });
  write(join(res, `mipmap-${dpi}/ic_launcher_round.png`), size, { view: 92, round: true });
}
// Feature graphic (1024x500): the bus on the left of a wide green band.
const fw = 1024, fh = 500;
{
  const raw = Buffer.alloc((fw * 4 + 1) * fh);
  for (let y = 0; y < fh; y++) {
    raw[y * (fw * 4 + 1)] = 0;
    for (let x = 0; x < fw; x++) {
      const u = (x - 90) / fh, v = y / fh;
      const [r, g, b] = u >= 0 && u <= 1 ? art(u, v, { view: 100 }) : mix(BG_TOP, BG_BOTTOM, clamp(v * 0.9));
      const o = y * (fw * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(fw, 0); ihdr.writeUInt32BE(fh, 4); ihdr[8] = 8; ihdr[9] = 6;
  const p = join(root, "fastlane/metadata/android/en-US/images/featureGraphic.png");
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
}
console.log("icons written");
