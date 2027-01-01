#!/usr/bin/env node
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync, inflateSync } from 'node:zlib';

import { loadSharp } from './lib.mjs';

const FLIP_H = 0x80000000;
const FLIP_V = 0x40000000;
const FLIP_D = 0x20000000;
const GID_MASK = 0x0fffffff;

function unescapeXml(value) {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function parseAttributes(raw) {
  const attrs = {};
  for (const match of raw.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu)) {
    attrs[match[1]] = unescapeXml(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

/** Minimal XML DOM parser for Tiled .tmx and .tsx files. */
export function parseXml(source) {
  const cleaned = source.replace(/<\?[\s\S]*?\?>/gu, '').replace(/<!--[\s\S]*?-->/gu, '');
  const root = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const token = /<\/([A-Za-z_][\w:.-]*)\s*>|<([A-Za-z_][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)\s*>|([^<]+)/gu;
  for (const match of cleaned.matchAll(token)) {
    const [, closeTag, openTag, rawAttrs, selfClose, text] = match;
    const parent = stack[stack.length - 1];
    if (closeTag) {
      if (stack.length > 1 && parent.tag === closeTag) stack.pop();
    } else if (openTag) {
      const node = { tag: openTag, attrs: parseAttributes(rawAttrs ?? ''), children: [], text: '' };
      parent.children.push(node);
      if (!selfClose) stack.push(node);
    } else if (text) {
      parent.text += text;
    }
  }
  return root.children[0] ?? null;
}

function parseColor(hex) {
  if (!hex) return null;
  const clean = hex.trim().replace(/^#/u, '');
  if (clean.length === 6) {
    return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16), 255];
  }
  if (clean.length === 8) {
    return [
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
      parseInt(clean.slice(6, 8), 16),
      parseInt(clean.slice(0, 2), 16),
    ];
  }
  return null;
}

async function decodeImage(filePath, transHex) {
  const sharp = loadSharp();
  const { data, info } = await sharp(filePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const trans = parseColor(transHex);
  if (trans) {
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === trans[0] && data[i + 1] === trans[1] && data[i + 2] === trans[2]) data[i + 3] = 0;
    }
  }
  return { data, width: info.width, height: info.height };
}

async function loadTileset(node, mapDir) {
  const firstgid = Number(node.attrs.firstgid ?? 1);
  let tsNode = node;
  let baseDir = mapDir;
  if (node.attrs.source) {
    const tsxPath = path.resolve(mapDir, node.attrs.source);
    const tsxXml = await readFile(tsxPath, 'utf8');
    tsNode = parseXml(tsxXml);
    if (!tsNode || tsNode.tag !== 'tileset') throw new Error(`Invalid TSX tileset: ${tsxPath}`);
    baseDir = path.dirname(tsxPath);
  }
  const tilewidth = Number(tsNode.attrs.tilewidth ?? 0);
  const tileheight = Number(tsNode.attrs.tileheight ?? 0);
  const spacing = Number(tsNode.attrs.spacing ?? 0);
  const margin = Number(tsNode.attrs.margin ?? 0);
  const imageNode = tsNode.children.find((child) => child.tag === 'image');
  if (imageNode?.attrs.source) {
    const sheet = await decodeImage(path.resolve(baseDir, imageNode.attrs.source), imageNode.attrs.trans);
    const columns =
      Number(tsNode.attrs.columns) ||
      Math.max(1, Math.floor((sheet.width - 2 * margin + spacing) / (tilewidth + spacing)));
    const rows = Math.max(1, Math.floor((sheet.height - 2 * margin + spacing) / (tileheight + spacing)));
    const tilecount = Number(tsNode.attrs.tilecount) || columns * rows;
    return { firstgid, tilewidth, tileheight, spacing, margin, columns, tilecount, sheet, tiles: null };
  }
  const tiles = new Map();
  for (const child of tsNode.children) {
    if (child.tag !== 'tile') continue;
    const img = child.children.find((c) => c.tag === 'image');
    if (!img?.attrs.source) continue;
    const id = Number(child.attrs.id ?? 0);
    tiles.set(id, await decodeImage(path.resolve(baseDir, img.attrs.source), img.attrs.trans));
  }
  return {
    firstgid,
    tilewidth,
    tileheight,
    spacing: 0,
    margin: 0,
    columns: 1,
    tilecount: tiles.size,
    sheet: null,
    tiles,
  };
}

function decodeLayerGids(dataNode, expectedCount) {
  const encoding = dataNode.attrs.encoding ?? '';
  const compression = dataNode.attrs.compression ?? '';
  if (encoding === 'csv') {
    const values = dataNode.text
      .trim()
      .split(/[\s,]+/u)
      .filter(Boolean)
      .map((s) => Number(s) >>> 0);
    if (values.length < expectedCount)
      throw new Error(`CSV layer has ${values.length} tiles, expected ${expectedCount}`);
    return values;
  }
  if (encoding === 'base64') {
    let raw = Buffer.from(dataNode.text.replace(/\s+/gu, ''), 'base64');
    if (compression === 'zlib') raw = inflateSync(raw);
    else if (compression === 'gzip') raw = gunzipSync(raw);
    else if (compression !== '') throw new Error(`Unsupported TMX compression: ${compression}`);
    const count = Math.floor(raw.length / 4);
    if (count < expectedCount) throw new Error(`Base64 layer has ${count} tiles, expected ${expectedCount}`);
    const gids = new Array(expectedCount);
    for (let i = 0; i < expectedCount; i += 1) gids[i] = raw.readUInt32LE(i * 4);
    return gids;
  }
  if (encoding === '') {
    return dataNode.children.filter((c) => c.tag === 'tile').map((c) => Number(c.attrs.gid ?? 0) >>> 0);
  }
  throw new Error(`Unsupported TMX layer encoding: ${encoding}`);
}

function resolveTileset(tilesets, gid) {
  for (let i = tilesets.length - 1; i >= 0; i -= 1) {
    if (gid >= tilesets[i].firstgid) return tilesets[i];
  }
  return null;
}

function blendTile(canvas, canvasW, canvasH, src, srcRect, destX, destY, flags, opacity) {
  const { flipH, flipV, flipD } = flags;
  const outW = flipD ? srcRect.h : srcRect.w;
  const outH = flipD ? srcRect.w : srcRect.h;
  for (let sy = 0; sy < srcRect.h; sy += 1) {
    for (let sx = 0; sx < srcRect.w; sx += 1) {
      const si = ((srcRect.y + sy) * src.width + (srcRect.x + sx)) * 4;
      const sa = (src.data[si + 3] / 255) * opacity;
      if (sa <= 0) continue;
      let dx = flipD ? sy : sx;
      let dy = flipD ? sx : sy;
      if (flipH) dx = outW - 1 - dx;
      if (flipV) dy = outH - 1 - dy;
      const px = destX + dx;
      const py = destY + dy;
      if (px < 0 || py < 0 || px >= canvasW || py >= canvasH) continue;
      const di = (py * canvasW + px) * 4;
      const da = canvas[di + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;
      canvas[di] = Math.round((src.data[si] * sa + canvas[di] * da * (1 - sa)) / outA);
      canvas[di + 1] = Math.round((src.data[si + 1] * sa + canvas[di + 1] * da * (1 - sa)) / outA);
      canvas[di + 2] = Math.round((src.data[si + 2] * sa + canvas[di + 2] * da * (1 - sa)) / outA);
      canvas[di + 3] = Math.round(outA * 255);
    }
  }
}

function integerScaleRgba(src, width, height, scale) {
  if (scale === 1) return { data: src, width, height };
  const outW = width * scale;
  const outH = height * scale;
  const out = Buffer.alloc(outW * outH * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const si = (y * width + x) * 4;
      for (let sy = 0; sy < scale; sy += 1) {
        for (let sx = 0; sx < scale; sx += 1) {
          const di = ((y * scale + sy) * outW + (x * scale + sx)) * 4;
          out[di] = src[si];
          out[di + 1] = src[si + 1];
          out[di + 2] = src[si + 2];
          out[di + 3] = src[si + 3];
        }
      }
    }
  }
  return { data: out, width: outW, height: outH };
}

function collectLayers(node, parentOpacity, parentOffX, parentOffY, out) {
  for (const child of node.children) {
    if (child.attrs.visible === '0') continue;
    const opacity = parentOpacity * (child.attrs.opacity !== undefined ? Number(child.attrs.opacity) : 1);
    const offsetX = parentOffX + Math.round(Number(child.attrs.offsetx ?? 0));
    const offsetY = parentOffY + Math.round(Number(child.attrs.offsety ?? 0));
    if (child.tag === 'group') {
      collectLayers(child, opacity, offsetX, offsetY, out);
    } else if (child.tag === 'layer') {
      out.push({ node: child, opacity, offsetX, offsetY });
    }
  }
}

function renderLayer(canvas, baseW, baseH, mapW, mapH, tileW, tileH, tilesets, layer) {
  const dataNode = layer.node.children.find((c) => c.tag === 'data');
  if (!dataNode) return false;
  const layerW = Number(layer.node.attrs.width ?? mapW);
  const layerH = Number(layer.node.attrs.height ?? mapH);
  const gids = decodeLayerGids(dataNode, layerW * layerH);
  for (let i = 0; i < gids.length; i += 1) {
    const rawGid = gids[i];
    if (!rawGid) continue;
    const gid = rawGid & GID_MASK;
    const ts = resolveTileset(tilesets, gid);
    if (!ts) continue;
    const localId = gid - ts.firstgid;
    const flags = {
      flipH: (rawGid & FLIP_H) !== 0,
      flipV: (rawGid & FLIP_V) !== 0,
      flipD: (rawGid & FLIP_D) !== 0,
    };
    const col = i % layerW;
    const row = Math.floor(i / layerW);
    let src;
    let rect;
    if (ts.sheet) {
      const tx = localId % ts.columns;
      const ty = Math.floor(localId / ts.columns);
      src = ts.sheet;
      rect = {
        x: ts.margin + tx * (ts.tilewidth + ts.spacing),
        y: ts.margin + ty * (ts.tileheight + ts.spacing),
        w: ts.tilewidth,
        h: ts.tileheight,
      };
    } else {
      src = ts.tiles?.get(localId);
      if (!src) continue;
      rect = { x: 0, y: 0, w: src.width, h: src.height };
    }
    const destX = col * tileW + layer.offsetX;
    const destY = (row + 1) * tileH - (flags.flipD ? rect.w : rect.h) + layer.offsetY;
    blendTile(canvas, baseW, baseH, src, rect, destX, destY, flags, layer.opacity);
  }
  return true;
}

/** Render a Tiled .tmx map with its own tilesets to a PNG at a whole-number scale. */
export async function renderTiledMap({ mapPath, outPath, scale = 1 }) {
  if (!Number.isInteger(scale) || scale < 1) {
    throw new Error(`scale must be a positive whole number, got ${scale}`);
  }
  const absMap = path.resolve(mapPath);
  const mapDir = path.dirname(absMap);
  const xml = await readFile(absMap, 'utf8');
  const mapNode = parseXml(xml);
  if (!mapNode || mapNode.tag !== 'map') throw new Error(`Invalid TMX file: ${absMap}`);

  const mapW = Number(mapNode.attrs.width);
  const mapH = Number(mapNode.attrs.height);
  const tileW = Number(mapNode.attrs.tilewidth);
  const tileH = Number(mapNode.attrs.tileheight);
  if (!mapW || !mapH || !tileW || !tileH) throw new Error(`TMX map missing dimensions: ${absMap}`);

  const tilesets = [];
  for (const child of mapNode.children) {
    if (child.tag === 'tileset') tilesets.push(await loadTileset(child, mapDir));
  }
  tilesets.sort((a, b) => a.firstgid - b.firstgid);

  const baseW = mapW * tileW;
  const baseH = mapH * tileH;
  const canvas = Buffer.alloc(baseW * baseH * 4);
  const bg = parseColor(mapNode.attrs.backgroundcolor);
  if (bg) {
    for (let i = 0; i < canvas.length; i += 4) {
      canvas[i] = bg[0];
      canvas[i + 1] = bg[1];
      canvas[i + 2] = bg[2];
      canvas[i + 3] = bg[3];
    }
  }

  const layers = [];
  collectLayers(mapNode, 1, 0, 0, layers);
  let layersRendered = 0;
  for (const layer of layers) {
    if (renderLayer(canvas, baseW, baseH, mapW, mapH, tileW, tileH, tilesets, layer)) {
      layersRendered += 1;
    }
  }

  const scaled = integerScaleRgba(canvas, baseW, baseH, scale);
  const sharp = loadSharp();
  const png = await sharp(scaled.data, {
    raw: { width: scaled.width, height: scaled.height, channels: 4 },
  })
    .png()
    .toBuffer();

  if (outPath) {
    await mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
    await sharp(png).toFile(outPath);
  }
  return {
    width: scaled.width,
    height: scaled.height,
    baseWidth: baseW,
    baseHeight: baseH,
    scale,
    layersRendered,
    tilesetsLoaded: tilesets.length,
    buffer: png,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      map: { type: 'string' },
      out: { type: 'string' },
      scale: { type: 'string', default: '1' },
    },
  });
  if (!values.map || !values.out) {
    console.error('Usage: render-tiled.mjs --map <level.tmx> --out <map.png> [--scale 2]');
    process.exit(2);
  }
  const scale = Number(values.scale);
  const info = await renderTiledMap({ mapPath: values.map, outPath: values.out, scale });
  console.log(
    JSON.stringify({
      out: values.out,
      width: info.width,
      height: info.height,
      scale: info.scale,
      layers: info.layersRendered,
      tilesets: info.tilesetsLoaded,
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
