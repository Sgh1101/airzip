// Generates a crisp 256x256 macOS-style squircle blue zipper icon (assets/icon.ico)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 256;
const rgba = Buffer.alloc(SIZE * SIZE * 4);

function setPixel(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  const idx = (y * SIZE + x) * 4;
  const srcA = a / 255;
  const dstA = rgba[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  rgba[idx] = Math.round((r * srcA + rgba[idx] * dstA * (1 - srcA)) / outA);
  rgba[idx + 1] = Math.round((g * srcA + rgba[idx + 1] * dstA * (1 - srcA)) / outA);
  rgba[idx + 2] = Math.round((b * srcA + rgba[idx + 2] * dstA * (1 - srcA)) / outA);
  rgba[idx + 3] = Math.round(outA * 255);
}

function insideRoundRect(x, y, rx, ry, rw, rh, rad) {
  const cx = Math.max(rx + rad, Math.min(x, rx + rw - rad));
  const cy = Math.max(ry + rad, Math.min(y, ry + rh - rad));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= rad * rad;
}

// 1. macOS Squircle Background (#38A1FF -> #0066FF)
const pad = 16;
const box = SIZE - pad * 2;
const rad = 52;
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    if (insideRoundRect(x, y, pad, pad, box, box, rad)) {
      const t = (x + y) / (SIZE * 2);
      const r = Math.round(56 * (1 - t) + 0 * t);
      const g = Math.round(161 * (1 - t) + 102 * t);
      const b = Math.round(255 * (1 - t) + 255 * t);
      setPixel(x, y, r, g, b, 255);
    }
  }
}

// 2. Zipper track
for (let y = 36; y < 164; y++) {
  for (let x = 112; x < 144; x++) {
    if (insideRoundRect(x, y, 112, 36, 32, 128, 16)) {
      setPixel(x, y, 255, 255, 255, 58);
    }
  }
}

// 3. Zipper teeth
for (let i = 0; i < 4; i++) {
  const ty = 48 + i * 26;
  for (let y = ty; y < ty + 14; y++) {
    for (let x = 118; x < 138; x++) {
      if (insideRoundRect(x, y, 118, ty, 20, 14, 5)) {
        setPixel(x, y, 255, 255, 255, 255);
      }
    }
  }
}

// 4. Zipper pull tab
for (let y = 152; y < 214; y++) {
  for (let x = 96; x < 160; x++) {
    if (insideRoundRect(x, y, 96, 152, 64, 62, 20)) {
      setPixel(x, y, 255, 255, 255, 255);
    }
  }
}

// 5. Pull tab hole
for (let y = 172; y < 198; y++) {
  for (let x = 115; x < 141; x++) {
    const dx = x - 128;
    const dy = y - 185;
    if (dx * dx + dy * dy <= 10 * 10) {
      setPixel(x, y, 0, 122, 255, 255);
    }
  }
}

// Encode PNG
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

const rawRows = Buffer.alloc(SIZE * (1 + SIZE * 4));
for (let y = 0; y < SIZE; y++) {
  rawRows[y * (1 + SIZE * 4)] = 0;
  rgba.copy(rawRows, y * (1 + SIZE * 4) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk('IHDR', ihdr),
  pngChunk('IDAT', zlib.deflateSync(rawRows)),
  pngChunk('IEND', Buffer.alloc(0))
]);

// Wrap PNG into ICO (Windows Vista+ native PNG-in-ICO format)
const icoHeader = Buffer.alloc(6 + 16);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // ICO type
icoHeader.writeUInt16LE(1, 4); // 1 image
icoHeader[6] = 0;  // width 256
icoHeader[7] = 0;  // height 256
icoHeader[8] = 0;  // colors
icoHeader[9] = 0;  // reserved
icoHeader.writeUInt16LE(1, 10); // planes
icoHeader.writeUInt16LE(32, 12); // bpp
icoHeader.writeUInt32LE(png.length, 14);
icoHeader.writeUInt32LE(22, 18); // offset

const assetsDir = path.join(__dirname, '..', 'assets');
fs.mkdirSync(assetsDir, { recursive: true });
fs.writeFileSync(path.join(assetsDir, 'icon.ico'), Buffer.concat([icoHeader, png]));
fs.writeFileSync(path.join(assetsDir, 'icon.png'), png);
console.log('Generated assets/icon.ico and assets/icon.png');
