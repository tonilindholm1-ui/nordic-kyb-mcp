import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const outDir = resolve(root, "public-assets/icons");
mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0; // filter none
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", deflateSync(raw)),
    makeChunk("IEND", Buffer.alloc(0))
  ]);
}

function blendPixel(buf, w, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= w || y >= w || a <= 0) return;
  const idx = (y * w + x) * 4;
  const alpha = Math.min(1, a);
  const inv = 1 - alpha;
  buf[idx] = Math.round(buf[idx] * inv + r * alpha);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + g * alpha);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + b * alpha);
  buf[idx + 3] = 255;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function renderIcon(mode) {
  const S = 512;
  const buf = Buffer.alloc(S * S * 4);

  // Nordic deep navy gradient background
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const t = (x + y) / (2 * S);
      const idx = (y * S + x) * 4;
      buf[idx] = Math.round(10 + t * 8);
      buf[idx + 1] = Math.round(24 + t * 20);
      buf[idx + 2] = Math.round(44 + t * 34);
      buf[idx + 3] = 255;
    }
  }

  // Subtle glow circle
  const cx = 256;
  const cy = 256;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d < 200) {
        const a = (1 - d / 200) * 0.22;
        if (mode === "kyb") blendPixel(buf, S, x, y, 56, 189, 248, a);
        else if (mode === "peppol") blendPixel(buf, S, x, y, 129, 140, 248, a);
        else if (mode === "eudr") blendPixel(buf, S, x, y, 34, 197, 94, a);
        else blendPixel(buf, S, x, y, 16, 185, 129, a);
      }
    }
  }

  if (mode === "kyb") {
    // Geometric shield outline + fill
    const pts = [
      [256, 92],
      [382, 138],
      [382, 255],
      [256, 412],
      [130, 255],
      [130, 138]
    ];
    for (let y = 80; y < 425; y++) {
      for (let x = 115; x < 395; x++) {
        // Point-in-polygon
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const xi = pts[i][0], yi = pts[i][1];
          const xj = pts[j][0], yj = pts[j][1];
          const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
          if (intersect) inside = !inside;
        }
        if (inside) blendPixel(buf, S, x, y, 18, 45, 78, 0.92);

        // Border thickness 12px
        let minD = 999;
        for (let i = 0; i < pts.length; i++) {
          const p1 = pts[i];
          const p2 = pts[(i + 1) % pts.length];
          minD = Math.min(minD, distToSegment(x, y, p1[0], p1[1], p2[0], p2[1]));
        }
        if (minD < 11) {
          const aa = minD < 9 ? 1 : (11 - minD) / 2;
          blendPixel(buf, S, x, y, 56, 189, 248, aa);
        }
      }
    }
    // Gold checkmark inside shield
    for (let y = 170; y < 340; y++) {
      for (let x = 170; x < 345; x++) {
        const d1 = distToSegment(x, y, 195, 252, 238, 296);
        const d2 = distToSegment(x, y, 238, 296, 322, 200);
        const d = Math.min(d1, d2);
        if (d < 16) {
          const aa = d < 14 ? 1 : (16 - d) / 2;
          blendPixel(buf, S, x, y, 250, 204, 21, aa);
        }
      }
    }
  } else if (mode === "peppol") {
    // Global globe ring + horizontal/vertical meridians + cyan routing node
    for (let y = 90; y < 422; y++) {
      for (let x = 90; x < 422; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d < 142) blendPixel(buf, S, x, y, 22, 34, 78, 0.92);
        const ring = Math.abs(d - 142);
        if (ring < 10) blendPixel(buf, S, x, y, 99, 102, 241, ring < 8 ? 1 : (10 - ring) / 2);
        const eq = Math.abs(y - cy);
        if (d < 138 && eq < 7) blendPixel(buf, S, x, y, 56, 189, 248, 0.85);
        const mer = Math.abs(x - cx);
        if (d < 138 && mer < 7) blendPixel(buf, S, x, y, 56, 189, 248, 0.85);
      }
    }
    // Crisp white/cyan check node
    for (let y = 175; y < 335; y++) {
      for (let x = 175; x < 345; x++) {
        const d = Math.min(distToSegment(x, y, 196, 256, 238, 298), distToSegment(x, y, 238, 298, 322, 206));
        if (d < 15) blendPixel(buf, S, x, y, 52, 211, 153, d < 13 ? 1 : (15 - d) / 2);
      }
    }
  } else if (mode === "eudr") {
    // GeoJSON plot polygon (emerald) + coordinate vertices
    const pts = [
      [140, 148],
      [348, 112],
      [392, 278],
      [258, 396],
      [118, 312]
    ];
    for (let y = 100; y < 410; y++) {
      for (let x = 105; x < 405; x++) {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const xi = pts[i][0], yi = pts[i][1];
          const xj = pts[j][0], yj = pts[j][1];
          const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
          if (intersect) inside = !inside;
        }
        if (inside) blendPixel(buf, S, x, y, 14, 58, 42, 0.92);
        let minD = 999;
        for (let i = 0; i < pts.length; i++) {
          const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
          minD = Math.min(minD, distToSegment(x, y, p1[0], p1[1], p2[0], p2[1]));
        }
        if (minD < 11) blendPixel(buf, S, x, y, 52, 211, 153, minD < 9 ? 1 : (11 - minD) / 2);
      }
    }
    for (const [vx, vy] of pts) {
      for (let y = vy - 18; y <= vy + 18; y++) {
        for (let x = vx - 18; x <= vx + 18; x++) {
          const d = Math.hypot(x - vx, y - vy);
          if (d < 15) blendPixel(buf, S, x, y, 250, 204, 21, d < 13 ? 1 : (15 - d) / 2);
        }
      }
    }
  } else {
    // Digital document with emerald/cyan border + checkmark
    const left = 136, right = 376, top = 96, bottom = 416;
    for (let y = top - 14; y <= bottom + 14; y++) {
      for (let x = left - 14; x <= right + 14; x++) {
        const inDoc = x >= left && x <= right && y >= top && y <= bottom && !(x > 316 && y < 156 && x - 316 > y - 96);
        if (inDoc) blendPixel(buf, S, x, y, 16, 48, 68, 0.94);

        const edges = [
          [left, top, 316, top],
          [316, top, right, 156],
          [right, 156, right, bottom],
          [right, bottom, left, bottom],
          [left, bottom, left, top]
        ];
        let minD = 999;
        for (const [x1, y1, x2, y2] of edges) {
          minD = Math.min(minD, distToSegment(x, y, x1, y1, x2, y2));
        }
        if (minD < 11) {
          const aa = minD < 9 ? 1 : (11 - minD) / 2;
          blendPixel(buf, S, x, y, 52, 211, 153, aa);
        }
      }
    }
    // Document horizontal lines + crisp cyan checkmark
    for (let y = 160; y < 380; y++) {
      for (let x = 165; x < 345; x++) {
        const l1 = distToSegment(x, y, 180, 185, 290, 185);
        const l2 = distToSegment(x, y, 180, 225, 260, 225);
        const dLine = Math.min(l1, l2);
        if (dLine < 8) blendPixel(buf, S, x, y, 148, 163, 184, 0.8);

        const c1 = distToSegment(x, y, 195, 305, 238, 348);
        const c2 = distToSegment(x, y, 238, 348, 325, 255);
        const dc = Math.min(c1, c2);
        if (dc < 16) {
          const aa = dc < 14 ? 1 : (16 - dc) / 2;
          blendPixel(buf, S, x, y, 34, 211, 238, aa);
        }
      }
    }
  }

  return encodePng(S, S, buf);
}

writeFileSync(resolve(outDir, "nordic-kyb-icon.png"), renderIcon("kyb"));
writeFileSync(resolve(outDir, "nordic-vat-icon.png"), renderIcon("vat"));
writeFileSync(resolve(outDir, "global-peppol-icon.png"), renderIcon("peppol"));
writeFileSync(resolve(outDir, "eudr-compliance-icon.png"), renderIcon("eudr"));
console.log("Generated PNG icons in", outDir);
