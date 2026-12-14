// Generates the extension icons as PNGs with no image dependencies.
// Design: indigo rounded square with a white compass-style "pilot" mark.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const OUT = new URL('../public/icons/', import.meta.url);
mkdirSync(OUT, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Returns [r,g,b,a] in 0..1 for a point in unit coordinates (0..1).
function shade(x, y) {
  const r = 0.22; // corner radius
  const cx = Math.min(Math.max(x, r), 1 - r);
  const cy = Math.min(Math.max(y, r), 1 - r);
  if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) return [0, 0, 0, 0];
  const dx = x - 0.5;
  const dy = y - 0.5;
  const d = Math.hypot(dx, dy);
  const white = [1, 1, 1, 1];
  // Ring
  if (d > 0.27 && d < 0.34) return white;
  // Needle: a diamond pointing up-right
  const u = (dx - dy) / Math.SQRT2; // along needle axis
  const v = (dx + dy) / Math.SQRT2; // across
  if (Math.abs(u) * 0.28 + Math.abs(v) < 0.075 && Math.abs(u) < 0.25) {
    return u > 0 ? white : [0.75, 0.78, 1, 1];
  }
  // Background gradient indigo -> violet
  const t = (x + y) / 2;
  return [0.31 + 0.18 * t, 0.27 + 0.02 * t, 0.9 - 0.05 * t, 1];
}

for (const size of [16, 32, 48, 128]) {
  const ss = 4; // supersampling for anti-aliasing
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0, 0];
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const c = shade((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size);
          acc[0] += c[0] * c[3];
          acc[1] += c[1] * c[3];
          acc[2] += c[2] * c[3];
          acc[3] += c[3];
        }
      }
      const n = ss * ss;
      const a = acc[3] / n;
      const i = (py * size + px) * 4;
      buf[i] = a ? Math.round((acc[0] / acc[3]) * 255) : 0;
      buf[i + 1] = a ? Math.round((acc[1] / acc[3]) * 255) : 0;
      buf[i + 2] = a ? Math.round((acc[2] / acc[3]) * 255) : 0;
      buf[i + 3] = Math.round(a * 255);
    }
  }
  writeFileSync(new URL(`icon-${size}.png`, OUT), png(size, buf));
}
console.log('icons written to public/icons/');
