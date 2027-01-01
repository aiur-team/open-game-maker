#!/usr/bin/env node
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { escapeXml, loadSharp } from './lib.mjs';
import { renderTiledMap } from './render-tiled.mjs';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.next', '.vite', 'target']);
const IMAGE_EXTS = new Set(['.png', '.webp', '.jpg', '.jpeg', '.svg']);
const MAP_EXTS = new Set(['.tmx', '.tmj', '.ldtk', '.ogmo']);
const LOGO_PATTERNS = [
  { re: /(?:^|[/._-])logo(?:[/._-]|$)/iu, score: 100, tag: 'logo' },
  { re: /(?:^|[/._-])(wordmark|brand|emblem)(?:[/._-]|$)/iu, score: 90, tag: 'logo' },
  { re: /(?:^|[/._-])title(?:[/._-]|$)/iu, score: 80, tag: 'title' },
  {
    re: /(?:^|[/._-])(cover|keyart|key-art|boxart|capsule|banner|header|thumb|thumbnail)(?:[/._-]|$)/iu,
    score: 70,
    tag: 'cover',
  },
  { re: /(?:^|[/._-])(splash|icon)(?:[/._-]|$)/iu, score: 50, tag: 'icon' },
];

async function walkFiles(dir, rootDir, out) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walkFiles(full, rootDir, out);
    } else if (entry.isFile()) {
      out.push({ abs: full, rel: path.relative(rootDir, full).split(path.sep).join('/') });
    }
  }
}

function classifyImage(relPath) {
  for (const rule of LOGO_PATTERNS) {
    if (rule.re.test(relPath)) return rule;
  }
  return null;
}

/** Find candidate logo/title/cover images and map files inside a repository. */
export async function scanRepo(repoDir) {
  const rootDir = path.resolve(repoDir);
  const files = [];
  await walkFiles(rootDir, rootDir, files);
  const sharp = loadSharp();
  const logos = [];
  const maps = [];

  for (const file of files) {
    const ext = path.extname(file.rel).toLowerCase();
    if (MAP_EXTS.has(ext)) {
      maps.push({
        kind: 'map',
        format: ext.slice(1),
        path: file.rel,
        absPath: file.abs,
        score: ext === '.tmx' ? 100 : 80,
      });
      continue;
    }
    if (ext === '.json' && /(?:^|[/._-])(map|level|tilemap|world)[0-9._-]*\.json$/iu.test(file.rel)) {
      maps.push({ kind: 'map', format: 'json', path: file.rel, absPath: file.abs, score: 60 });
      continue;
    }
    if (IMAGE_EXTS.has(ext)) {
      const hit = classifyImage(file.rel);
      if (!hit) continue;
      try {
        const meta = await sharp(file.abs).metadata();
        logos.push({
          kind: 'logo',
          tag: hit.tag,
          score: hit.score,
          path: file.rel,
          absPath: file.abs,
          width: meta.width ?? 0,
          height: meta.height ?? 0,
        });
      } catch {
        // Ignore corrupt or unreadable images.
      }
    }
  }

  logos.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  maps.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return { rootDir, logos, maps };
}

function makeCheckerSvg(w, h) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
      `<defs><pattern id="c" width="16" height="16" patternUnits="userSpaceOnUse">` +
      `<rect width="16" height="16" fill="#2a2f3a"/>` +
      `<rect width="8" height="8" fill="#353c4a"/><rect x="8" y="8" width="8" height="8" fill="#353c4a"/>` +
      `</pattern></defs><rect width="${w}" height="${h}" fill="url(#c)"/></svg>`,
  );
}

function makeLabelSvg(width, height, title, subtitle) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<rect width="${width}" height="${height}" fill="#141821"/>` +
      `<text x="8" y="17" fill="#f3f5f9" font-family="sans-serif" font-size="12" font-weight="700">${escapeXml(title)}</text>` +
      `<text x="8" y="34" fill="#9aa5b8" font-family="sans-serif" font-size="11">${escapeXml(subtitle)}</text>` +
      `</svg>`,
  );
}

async function renderCell(item, cellW, previewH, labelH) {
  const sharp = loadSharp();
  const cellH = previewH + labelH;
  let sourceBuf = null;
  let sizeLabel = item.format ?? '';

  if (item.kind === 'logo') {
    sourceBuf = item.absPath;
    sizeLabel = `${item.tag} · ${item.width}x${item.height}`;
  } else if (item.format === 'tmx') {
    try {
      const rendered = await renderTiledMap({ mapPath: item.absPath, scale: 1 });
      sourceBuf = rendered.buffer;
      sizeLabel = `tmx · ${rendered.width}x${rendered.height}`;
    } catch {
      sizeLabel = 'tmx · render failed';
    }
  }

  const composites = [{ input: makeCheckerSvg(cellW, previewH), left: 0, top: 0 }];
  if (sourceBuf) {
    const fitted = await sharp(sourceBuf)
      .resize(cellW - 16, previewH - 16, {
        fit: 'inside',
        withoutEnlargement: false,
        kernel: item.kind === 'map' ? sharp.kernel.nearest : sharp.kernel.lanczos3,
      })
      .png()
      .toBuffer({ resolveWithObject: true });
    composites.push({
      input: fitted.data,
      left: Math.round((cellW - fitted.info.width) / 2),
      top: Math.round((previewH - fitted.info.height) / 2),
    });
  }
  const shortName = item.path.length > 30 ? `...${item.path.slice(-27)}` : item.path;
  composites.push({ input: makeLabelSvg(cellW, labelH, shortName, sizeLabel), left: 0, top: previewH });

  return sharp({
    create: { width: cellW, height: cellH, channels: 4, background: { r: 20, g: 24, b: 33, alpha: 1 } },
  })
    .composite(composites)
    .png()
    .toBuffer();
}

/** Scan a repo for logos and maps and build a side-by-side contact sheet PNG. */
export async function buildContactSheet({ repoDir, outPath, jsonPath, cols = 4, cellWidth = 240 }) {
  const sharp = loadSharp();
  const found = await scanRepo(repoDir);
  const items = [...found.logos, ...found.maps];
  const pad = 16;
  const headerH = 44;
  const previewH = Math.round(cellWidth * 0.65);
  const labelH = 42;
  const cellH = previewH + labelH;
  const effectiveCols = Math.max(1, Math.min(cols, Math.max(1, items.length)));
  const rows = Math.max(1, Math.ceil(items.length / effectiveCols));
  const sheetW = effectiveCols * cellWidth + (effectiveCols + 1) * pad;
  const sheetH = headerH + rows * cellH + (rows + 1) * pad;

  const headerSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${headerH}">` +
      `<rect width="${sheetW}" height="${headerH}" fill="#10141c"/>` +
      `<text x="16" y="28" fill="#ffffff" font-family="sans-serif" font-size="16" font-weight="700">` +
      `${escapeXml(`Found ${found.logos.length} logo/title and ${found.maps.length} map candidate(s)`)}</text></svg>`,
  );
  const composites = [{ input: headerSvg, left: 0, top: 0 }];

  if (items.length === 0) {
    composites.push({
      input: makeLabelSvg(cellWidth, labelH, 'No logo or map files found', 'Check assets or capture gameplay'),
      left: pad,
      top: headerH + pad,
    });
  } else {
    for (let idx = 0; idx < items.length; idx += 1) {
      const col = idx % effectiveCols;
      const row = Math.floor(idx / effectiveCols);
      const tile = await renderCell(items[idx], cellWidth, previewH, labelH);
      composites.push({
        input: tile,
        left: pad + col * (cellWidth + pad),
        top: headerH + pad + row * (cellH + pad),
      });
    }
  }

  await mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
  await sharp({
    create: { width: sheetW, height: sheetH, channels: 4, background: { r: 27, g: 31, b: 40, alpha: 1 } },
  })
    .composite(composites)
    .png()
    .toFile(outPath);

  const summary = {
    logos: found.logos.map(({ kind, tag, path: rel, width, height }) => ({ kind, tag, path: rel, width, height })),
    maps: found.maps.map(({ kind, format, path: rel }) => ({ kind, format, path: rel })),
    sheet: { path: outPath, width: sheetW, height: sheetH },
  };
  if (jsonPath) {
    await mkdir(path.dirname(path.resolve(jsonPath)), { recursive: true });
    await writeFile(jsonPath, `${JSON.stringify(summary, null, 2)}\n`);
  }
  return summary;
}

async function main() {
  const { values } = parseArgs({
    options: {
      repo: { type: 'string' },
      out: { type: 'string' },
      json: { type: 'string' },
      cols: { type: 'string', default: '4' },
      cell: { type: 'string', default: '240' },
    },
  });
  if (!values.repo || !values.out) {
    console.error('Usage: find-assets.mjs --repo <dir> --out <sheet.png> [--json <assets.json>] [--cols 4]');
    process.exit(2);
  }
  const summary = await buildContactSheet({
    repoDir: values.repo,
    outPath: values.out,
    jsonPath: values.json,
    cols: Number(values.cols),
    cellWidth: Number(values.cell),
  });
  console.log(JSON.stringify(summary));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
