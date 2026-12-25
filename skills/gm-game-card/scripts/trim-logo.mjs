#!/usr/bin/env node
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { loadSharp } from './lib.mjs';

function parseHexRgb(hex) {
  const clean = hex.trim().replace(/^#/u, '');
  if (!/^[0-9a-fA-F]{6}$/u.test(clean)) throw new Error(`Invalid hex color: ${hex}`);
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

function rgbDist(data, idx, bg) {
  const dr = data[idx] - bg[0];
  const dg = data[idx + 1] - bg[1];
  const db = data[idx + 2] - bg[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function detectBorderBackground(data, width, height) {
  const borderPixels = [];
  for (let x = 0; x < width; x += 1) {
    borderPixels.push(x, (height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    borderPixels.push(y * width, y * width + (width - 1));
  }
  let transparentCount = 0;
  const opaque = [];
  for (const p of borderPixels) {
    const i = p * 4;
    if (data[i + 3] <= 16) transparentCount += 1;
    else opaque.push([data[i], data[i + 1], data[i + 2]]);
  }
  if (transparentCount / Math.max(1, borderPixels.length) >= 0.75) return null;
  const median = (ch) => {
    const vals = opaque.map((rgb) => rgb[ch]).sort((a, b) => a - b);
    return vals[Math.floor(vals.length / 2)] ?? 0;
  };
  return [median(0), median(1), median(2)];
}

function floodRemoveBackground(data, width, height, bg, tolerance) {
  const visited = new Uint8Array(width * height);
  const bgMask = new Uint8Array(width * height);
  const queue = [];
  const trySeed = (x, y) => {
    const p = y * width + x;
    if (visited[p]) return;
    const i = p * 4;
    if (data[i + 3] <= 16 || rgbDist(data, i, bg) <= tolerance) {
      visited[p] = 1;
      queue.push(p);
    }
  };
  for (let x = 0; x < width; x += 1) {
    trySeed(x, 0);
    trySeed(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    trySeed(0, y);
    trySeed(width - 1, y);
  }
  let head = 0;
  while (head < queue.length) {
    const p = queue[head++];
    bgMask[p] = 1;
    data[p * 4 + 3] = 0;
    const x = p % width;
    const y = Math.floor(p / width);
    if (x > 0) trySeed(x - 1, y);
    if (x + 1 < width) trySeed(x + 1, y);
    if (y > 0) trySeed(x, y - 1);
    if (y + 1 < height) trySeed(x, y + 1);
  }
  return bgMask;
}

function dehaloEdges(data, width, height, bg, bgMask, tolerance, alphaFloor) {
  let dehaloed = 0;
  const fringeMax = tolerance * 2.4;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const i = p * 4;
      const alpha = data[i + 3];
      if (alpha === 0) continue;
      if (alpha < alphaFloor) {
        data[i + 3] = 0;
        dehaloed += 1;
        continue;
      }
      const touchesTransparent =
        (x > 0 && data[(p - 1) * 4 + 3] === 0) ||
        (x + 1 < width && data[(p + 1) * 4 + 3] === 0) ||
        (y > 0 && data[(p - width) * 4 + 3] === 0) ||
        (y + 1 < height && data[(p + width) * 4 + 3] === 0);
      if (!touchesTransparent) continue;

      if (bg && bgMask) {
        const dist = rgbDist(data, i, bg);
        if (dist < fringeMax) {
          const newAlpha = Math.max(
            0,
            Math.min(1, (dist - tolerance * 0.5) / Math.max(1, fringeMax - tolerance * 0.5)),
          );
          const aByte = Math.round(newAlpha * alpha);
          if (aByte < alphaFloor) {
            data[i + 3] = 0;
          } else {
            const aFrac = aByte / 255;
            for (let c = 0; c < 3; c += 1) {
              data[i + c] = Math.max(0, Math.min(255, Math.round((data[i + c] - (1 - aFrac) * bg[c]) / aFrac)));
            }
            data[i + 3] = aByte;
          }
          dehaloed += 1;
          continue;
        }
      }
      if (alpha < 245) {
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const ni = (ny * width + nx) * 4;
            if (data[ni + 3] >= 245) {
              sr += data[ni];
              sg += data[ni + 1];
              sb += data[ni + 2];
              count += 1;
            }
          }
        }
        if (count > 0) {
          data[i] = Math.round(sr / count);
          data[i + 1] = Math.round(sg / count);
          data[i + 2] = Math.round(sb / count);
          dehaloed += 1;
        }
      }
    }
  }
  return dehaloed;
}

function findAlphaBounds(data, width, height) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** Trim a logo to its tight transparent edges and remove background/edge halo. */
export async function trimLogo({ inPath, outPath, bg = 'auto', tolerance = 28, alphaFloor = 16, pad = 0 }) {
  const sharp = loadSharp();
  const { data, info } = await sharp(inPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixels = Buffer.from(data);
  const bgRgb =
    bg === 'none' ? null : bg === 'auto' ? detectBorderBackground(pixels, info.width, info.height) : parseHexRgb(bg);
  const bgMask = bgRgb ? floodRemoveBackground(pixels, info.width, info.height, bgRgb, tolerance) : null;
  const dehaloedPixels = dehaloEdges(pixels, info.width, info.height, bgRgb, bgMask, tolerance, alphaFloor);
  const bbox = findAlphaBounds(pixels, info.width, info.height);
  if (!bbox) throw new Error(`Logo became completely transparent after trimming: ${inPath}`);

  let pipeline = sharp(pixels, { raw: { width: info.width, height: info.height, channels: 4 } }).extract(bbox);
  if (pad > 0) {
    pipeline = pipeline.extend({
      top: pad,
      bottom: pad,
      left: pad,
      right: pad,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    });
  }
  const outBuf = await pipeline.png().toBuffer();
  if (outPath) {
    await mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
    await sharp(outBuf).toFile(outPath);
  }
  return {
    width: bbox.width + pad * 2,
    height: bbox.height + pad * 2,
    trimmedFrom: { width: info.width, height: info.height },
    bbox,
    removedBackground: bgRgb,
    dehaloedPixels,
    buffer: outBuf,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      in: { type: 'string' },
      out: { type: 'string' },
      bg: { type: 'string', default: 'auto' },
      tolerance: { type: 'string', default: '28' },
      'alpha-floor': { type: 'string', default: '16' },
      pad: { type: 'string', default: '0' },
    },
  });
  if (!values.in || !values.out) {
    console.error('Usage: trim-logo.mjs --in <raw-logo.png> --out <logo.png> [--bg auto|#ffffff] [--tolerance 28]');
    process.exit(2);
  }
  const info = await trimLogo({
    inPath: values.in,
    outPath: values.out,
    bg: values.bg,
    tolerance: Number(values.tolerance),
    alphaFloor: Number(values['alpha-floor']),
    pad: Number(values.pad),
  });
  console.log(
    JSON.stringify({
      out: values.out,
      width: info.width,
      height: info.height,
      trimmedFrom: info.trimmedFrom,
      removedBackground: info.removedBackground,
      dehaloedPixels: info.dehaloedPixels,
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
