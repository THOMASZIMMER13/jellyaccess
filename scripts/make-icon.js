// Génère l'icône de l'app (1024x1024 PNG) sans dépendance externe.
// Design : fond sombre, disque bleu accent, triangle « lecture » évidé.
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const SIZE = 1024;
const BG = [13, 15, 20]; // #0d0f14
const ACCENT = [110, 168, 254]; // #6ea8fe

// Table CRC32 pour les chunks PNG.
const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// Anti-crénelage par échantillonnage 3x3 : évite les bords en escalier.
function coverage(x, y, test) {
  let hits = 0;
  for (let sy = 0; sy < 3; sy++) {
    for (let sx = 0; sx < 3; sx++) {
      if (test(x + (sx + 0.5) / 3, y + (sy + 0.5) / 3)) hits++;
    }
  }
  return hits / 9;
}

const cx = SIZE / 2;
const cy = SIZE / 2;
const radius = 400;

// Triangle « lecture » pointant à droite, centré optiquement.
const tri = [
  [430, 318],
  [430, 706],
  [742, 512],
];

function inCircle(x, y) {
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function inTriangle(x, y) {
  const [a, b, c] = tri;
  const sign = (p1, p2, p3) => (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1]);
  const d1 = sign([x, y], a, b);
  const d2 = sign([x, y], b, c);
  const d3 = sign([x, y], c, a);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

function mix(base, over, alpha) {
  return [
    Math.round(base[0] + (over[0] - base[0]) * alpha),
    Math.round(base[1] + (over[1] - base[1]) * alpha),
    Math.round(base[2] + (over[2] - base[2]) * alpha),
  ];
}

// Une ligne = 1 octet de filtre (0) + 3 octets par pixel.
const raw = Buffer.alloc(SIZE * (1 + SIZE * 3));
let off = 0;
for (let y = 0; y < SIZE; y++) {
  raw[off++] = 0;
  for (let x = 0; x < SIZE; x++) {
    let color = BG;
    const cCircle = coverage(x, y, inCircle);
    if (cCircle > 0) color = mix(color, ACCENT, cCircle);
    const cTri = coverage(x, y, inTriangle);
    if (cTri > 0) color = mix(color, BG, cTri);
    raw[off++] = color[0];
    raw[off++] = color[1];
    raw[off++] = color[2];
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // profondeur 8 bits
ihdr[9] = 2; // couleur RVB
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const out = path.join(__dirname, '..', 'assets', 'icon.png');
fs.writeFileSync(out, png);
console.log(`Icone ecrite : ${out} (${(png.length / 1024).toFixed(1)} Ko, ${SIZE}x${SIZE})`);
