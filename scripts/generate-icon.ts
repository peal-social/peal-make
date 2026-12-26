#!/usr/bin/env bun
/**
 * Generates assets/icon.png (512x512 RGBA PNG, <= 500 kB) from Peal's official
 * 3-facet isometric cube geometry (64x64 viewBox from packages/site/public/favicon.svg).
 *
 * Make.com logo rendering rules (custom-apps-documentation/create-your-first-app/app-logo.md):
 * - Transparent/white areas render as the app's Theme color (#415eee).
 * - Opaque black (#000000) areas render as full-opacity white.
 * - Intermediate dark/semi-transparent pixels blend between white and the Theme color,
 *   preserving the 3-facet isometric depth cleanly on Make's Peal Blue tile.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";

const SIZE = 512;
const SCALE = SIZE / 64; // 8px per SVG unit

interface Point {
  readonly x: number;
  readonly y: number;
}

// Evaluate quadratic Bezier curves into dense polygon vertices for clean AA rasterization.
function sampleQuad(p0: Point, p1: Point, p2: Point, steps = 16): Point[] {
  const pts: Point[] = [];
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const mt = 1 - t;
    pts.push({
      x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
      y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
    });
  }
  return pts;
}

type PathCmd =
  | { readonly kind: "M"; readonly x: number; readonly y: number }
  | { readonly kind: "L"; readonly x: number; readonly y: number }
  | {
      readonly kind: "Q";
      readonly cx: number;
      readonly cy: number;
      readonly x: number;
      readonly y: number;
    };

function flattenPolygon(cmds: readonly PathCmd[]): Point[] {
  const poly: Point[] = [];
  let cur: Point = { x: 0, y: 0 };
  for (const cmd of cmds) {
    if (cmd.kind === "M" || cmd.kind === "L") {
      cur = { x: cmd.x, y: cmd.y };
      poly.push(cur);
    } else {
      const next: Point = { x: cmd.x, y: cmd.y };
      poly.push(...sampleQuad(cur, { x: cmd.cx, y: cmd.cy }, next));
      cur = next;
    }
  }
  return poly;
}

// Exact facet clip paths from Peal's official favicon.svg (64x64 viewBox)
const TOP_FACET = flattenPolygon([
  { kind: "M", x: 11.13, y: 27.11 },
  { kind: "Q", cx: 9.83, cy: 26.36, x: 9.83, y: 24.86 },
  { kind: "L", x: 9.83, y: 22.4 },
  { kind: "Q", cx: 9.83, cy: 19.2, x: 12.6, y: 17.6 },
  { kind: "L", x: 29.23, y: 8 },
  { kind: "Q", cx: 32, cy: 6.4, x: 34.77, y: 8 },
  { kind: "L", x: 44.87, y: 13.83 },
  { kind: "Q", cx: 46.17, cy: 14.58, x: 44.87, y: 15.33 },
  { kind: "L", x: 26.46, y: 25.96 },
  { kind: "Q", cx: 24.9, cy: 26.86, x: 24.9, y: 28.66 },
  { kind: "L", x: 24.9, y: 33.56 },
  { kind: "Q", cx: 24.9, cy: 35.06, x: 23.6, y: 34.31 },
]);

const RIGHT_FACET = flattenPolygon([
  { kind: "M", x: 46.67, y: 16.37 },
  { kind: "Q", cx: 47.97, cy: 15.62, x: 49.27, y: 16.37 },
  { kind: "L", x: 51.4, y: 17.6 },
  { kind: "Q", cx: 54.17, cy: 19.2, x: 54.17, y: 22.4 },
  { kind: "L", x: 54.17, y: 41.6 },
  { kind: "Q", cx: 54.17, cy: 44.8, x: 51.4, y: 46.4 },
  { kind: "L", x: 41.3, y: 52.23 },
  { kind: "Q", cx: 40, cy: 52.98, x: 40, y: 51.48 },
  { kind: "L", x: 40, y: 30.22 },
  { kind: "Q", cx: 40, cy: 28.42, x: 38.44, y: 27.52 },
  { kind: "L", x: 34.2, y: 25.07 },
  { kind: "Q", cx: 32.9, cy: 24.32, x: 34.2, y: 23.57 },
]);

const BOTTOM_LEFT_FACET = flattenPolygon([
  { kind: "M", x: 38.2, y: 52.52 },
  { kind: "Q", cx: 38.2, cy: 54.02, x: 36.9, y: 54.77 },
  { kind: "L", x: 34.77, y: 56 },
  { kind: "Q", cx: 32, cy: 57.6, x: 29.23, y: 56 },
  { kind: "L", x: 12.6, y: 46.4 },
  { kind: "Q", cx: 9.83, cy: 44.8, x: 9.83, y: 41.6 },
  { kind: "L", x: 9.83, y: 29.94 },
  { kind: "Q", cx: 9.83, cy: 28.44, x: 11.13, y: 29.19 },
  { kind: "L", x: 29.54, y: 39.82 },
  { kind: "Q", cx: 31.1, cy: 40.72, x: 32.66, y: 39.82 },
  { kind: "L", x: 36.9, y: 37.37 },
  { kind: "Q", cx: 38.2, cy: 36.62, x: 38.2, y: 38.12 },
]);

function pointInPolygon(x: number, y: number, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const pi = poly[i];
    const pj = poly[j];
    if (!pi || !pj) continue;
    const intersects =
      pi.y > y !== pj.y > y &&
      x < ((pj.x - pi.x) * (y - pi.y)) / (pj.y - pi.y) + pi.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

const FACETS: readonly { readonly poly: readonly Point[]; readonly alpha: number }[] = [
  // Top facet: full black -> renders crisp white on Make's #415eee theme tile
  { poly: TOP_FACET, alpha: 255 },
  // Right facet: 84% opaque dark -> subtle mid-tone highlight on Make's theme tile
  { poly: RIGHT_FACET, alpha: 214 },
  // Bottom-left facet: 68% opaque dark -> layered depth on Make's theme tile
  { poly: BOTTOM_LEFT_FACET, alpha: 174 },
];

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i] ?? 0;
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBytes, data, crc]);
}

export function renderPealIconPng(): Buffer {
  // 4x4 supersampling per pixel for razor-sharp anti-aliased edges
  const sub = 4;
  const raw = Buffer.alloc(SIZE * (1 + SIZE * 4));

  for (let py = 0; py < SIZE; py += 1) {
    const rowOffset = py * (1 + SIZE * 4);
    raw[rowOffset] = 0; // filter type 0 (None)
    for (let px = 0; px < SIZE; px += 1) {
      let alphaSum = 0;
      for (let sy = 0; sy < sub; sy += 1) {
        const y = (py + (sy + 0.5) / sub) / SCALE;
        for (let sx = 0; sx < sub; sx += 1) {
          const x = (px + (sx + 0.5) / sub) / SCALE;
          for (const facet of FACETS) {
            if (pointInPolygon(x, y, facet.poly)) {
              alphaSum += facet.alpha;
              break;
            }
          }
        }
      }
      const alpha = Math.round(alphaSum / (sub * sub));
      const idx = rowOffset + 1 + px * 4;
      raw[idx] = 0; // R (opaque dark pixels per Make app-logo spec)
      raw[idx + 1] = 0; // G
      raw[idx + 2] = 0; // B
      raw[idx + 3] = alpha; // A (0 = transparent background -> Theme color)
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = deflateSync(raw, { level: 9 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

if (import.meta.main) {
  const outPath = path.resolve(import.meta.dir, "..", "assets", "icon.png");
  mkdirSync(path.dirname(outPath), { recursive: true });
  const png = renderPealIconPng();
  writeFileSync(outPath, png);
  console.log(`Generated ${outPath} (${SIZE}x${SIZE}, ${png.length} bytes)`);
}
