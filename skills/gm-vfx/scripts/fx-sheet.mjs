#!/usr/bin/env node
/*
 * Browse and preview the pixelfx library that ships in @gm/sdk/fx, without a browser.
 *
 *   node fx-sheet.mjs --list hit spark          names, size, length and description of effects matching every word
 *   node fx-sheet.mjs impacts/hit-spark melee/sword-slash --out shots/fx.png [--frames 8] [--scale 3]
 *        [--palette '#3a1408,#a8320c,#f07818,#ffc040,#fff0c0'] [--seed 7]
 *
 * The sheet has one row per effect (in argument order) and --frames columns spread evenly over each effect's length,
 * nearest-neighbour scaled on a dark checker so faint pixels show. Run it from a game directory (it imports that
 * game's @gm/sdk) or pass --sdk <path to the sdk package>.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

function parse(argv) {
  const o = { names: [], frames: 8, scale: 3, seed: 1 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--list') o.list = true;
    else if (['--out', '--palette', '--sdk'].includes(a)) o[a.slice(2)] = argv[++i];
    else if (['--frames', '--scale', '--seed'].includes(a)) o[a.slice(2)] = Number(argv[++i]);
    else if (a.startsWith('--')) throw new Error(`unknown flag ${a}`);
    else o.names.push(a);
  }
  if (!o.list && (!o.names.length || !o.out)) throw new Error('pass --list [words] or <effect names...> --out sheet.png');
  if (!(o.frames >= 1 && o.frames <= 32) || !(o.scale >= 1 && o.scale <= 8)) throw new Error('--frames 1-32, --scale 1-8');
  return o;
}

async function loadFx(sdkDir) {
  let dir = sdkDir ? resolve(sdkDir) : undefined;
  for (let d = process.cwd(); !dir; d = dirname(d)) {
    if (existsSync(join(d, 'node_modules/@gm/sdk/package.json'))) dir = join(d, 'node_modules/@gm/sdk');
    else if (dirname(d) === d) throw new Error('no @gm/sdk here: run from an installed game directory or pass --sdk');
  }
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  return import(pathToFileURL(join(dir, pkg.exports['./fx'].import)).href);
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
export function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function main() {
  const o = parse(process.argv.slice(2));
  const fx = await loadFx(o.sdk);
  if (o.list) {
    const words = o.names.map((w) => w.toLowerCase());
    for (const name of fx.listEffects()) {
      const { meta } = await fx.loadEffect(name);
      const text = `${name} ${meta.name ?? ''} ${(meta.tags ?? []).join(' ')} ${meta.desc ?? ''}`.toLowerCase();
      if (words.every((w) => text.includes(w)))
        console.log(`${name}  ${meta.size.join('x')}  ${meta.duration ?? 1}s${meta.loop ? ' loop' : ''}  ${meta.desc ?? ''}`);
    }
    return 0;
  }
  const palette = o.palette?.split(',').map((c) => c.trim());
  const rows = [];
  for (const name of o.names) {
    const effect = await fx.loadEffect(name);
    const rendered = fx.renderEffect(effect, { seed: o.seed, ...(palette ? { palette } : {}) });
    const picks = Array.from({ length: o.frames }, (_, i) => rendered.frames[Math.min(rendered.frames.length - 1, Math.round((i * (rendered.frames.length - 1)) / Math.max(1, o.frames - 1)))]);
    rows.push({ name, w: rendered.w, h: rendered.h, picks });
  }
  const cellW = Math.max(...rows.map((r) => r.w)) * o.scale;
  const cellH = Math.max(...rows.map((r) => r.h)) * o.scale;
  const width = cellW * o.frames;
  const height = cellH * rows.length;
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const v = ((x >> 4) + (y >> 4)) % 2 ? 34 : 22;
      out.set([v, v, v + 4, 255], (y * width + x) * 4);
    }
  rows.forEach((row, r) => row.picks.forEach((frame, c) => {
    for (let y = 0; y < row.h * o.scale; y += 1)
      for (let x = 0; x < row.w * o.scale; x += 1) {
        const s = (Math.floor(y / o.scale) * row.w + Math.floor(x / o.scale)) * 4;
        const a = frame.data[s + 3] / 255;
        if (!a) continue;
        const d = ((r * cellH + y) * width + c * cellW + x) * 4;
        for (let k = 0; k < 3; k += 1) out[d + k] = Math.round(frame.data[s + k] * a + out[d + k] * (1 - a));
      }
  }));
  writeFileSync(o.out, encodePng(width, height, out));
  console.log(`${o.out}: ${rows.length} rows x ${o.frames} frames (${width}x${height})`);
  rows.forEach((row, i) => console.log(`row ${i + 1}: ${row.name}`));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then((code) => process.exit(code), (error) => {
    console.error(error.message);
    process.exit(/unknown flag|pass --list|--frames 1-32/.test(error.message) ? 2 : 1);
  });
}
