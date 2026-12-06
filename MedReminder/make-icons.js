// Run once:  npm run icons
// Draws two app icons (a pill on a green background) with no extra libraries.
const fs = require('fs');
const zlib = require('zlib');

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function makePng(size) {
  const bg = [15, 118, 110], white = [255, 255, 255], mint = [153, 246, 228];
  // Pill = a thick line segment from A to B, drawn on the diagonal.
  const ax = size * 0.34, ay = size * 0.66, bx = size * 0.66, by = size * 0.34, r = size * 0.13;
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter type "none"
    for (let x = 0; x < size; x++) {
      let t = ((x - ax) * dx + (y - ay) * dy) / len2;
      const tc = Math.max(0, Math.min(1, t));
      const dist = Math.hypot(x - (ax + tc * dx), y - (ay + tc * dy));
      const cover = Math.max(0, Math.min(1, r - dist + 0.5)); // soft edge
      const pill = t < 0.5 ? white : mint;
      const i = y * (size * 4 + 1) + 1 + x * 4;
      for (let c = 0; c < 3; c++) raw[i + c] = Math.round(bg[c] * (1 - cover) + pill[c] * cover);
      raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

fs.mkdirSync('public/icons', { recursive: true });
for (const size of [192, 512]) {
  fs.writeFileSync(`public/icons/icon-${size}.png`, makePng(size));
  console.log(`Created public/icons/icon-${size}.png`);
}
