#!/usr/bin/env node
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { CARD_RULES, CARD_SIZES, escapeXml, loadSharp, stampPngText } from './lib.mjs';

async function prepareBackground(bgPath, bgMeta, targetW, targetH, pixelArt) {
  const sharp = loadSharp();
  if (pixelArt) {
    const coverScale = Math.max(targetW / bgMeta.width, targetH / bgMeta.height);
    const step = coverScale >= 1 ? Math.ceil(coverScale) : 1;
    const scaledW = bgMeta.width * step;
    const scaledH = bgMeta.height * step;
    let pipe = sharp(bgPath).ensureAlpha();
    if (step > 1) pipe = pipe.resize(scaledW, scaledH, { kernel: sharp.kernel.nearest, fit: 'fill' });
    if (scaledW >= targetW && scaledH >= targetH) {
      const left = Math.floor((scaledW - targetW) / (2 * step)) * step;
      const top = Math.floor((scaledH - targetH) / (2 * step)) * step;
      const buf = await pipe.extract({ left, top, width: targetW, height: targetH }).png().toBuffer();
      return { buffer: buf, scaleX: step, scaleY: step };
    }
    const buf = await pipe
      .resize(targetW, targetH, { fit: 'cover', position: 'centre', kernel: sharp.kernel.nearest })
      .png()
      .toBuffer();
    const actualScale = Math.max(targetW / bgMeta.width, targetH / bgMeta.height);
    return { buffer: buf, scaleX: actualScale, scaleY: actualScale };
  }

  const coverScale = Math.max(targetW / bgMeta.width, targetH / bgMeta.height);
  const buf = await sharp(bgPath)
    .ensureAlpha()
    .resize(targetW, targetH, { fit: 'cover', position: 'centre' })
    .png()
    .toBuffer();
  return { buffer: buf, scaleX: coverScale, scaleY: coverScale };
}

async function prepareLogo(logoPath, logoMeta, targetW, targetH, pixelArt, logoScaleFraction) {
  const sharp = loadSharp();
  const box = CARD_RULES.logoSafeBox;
  const maxW = Math.max(1, Math.floor(targetW * box.width * logoScaleFraction));
  const maxH = Math.max(1, Math.floor(targetH * box.height * logoScaleFraction));
  const fitScale = Math.min(maxW / logoMeta.width, maxH / logoMeta.height);

  let scale = fitScale;
  if (pixelArt && fitScale >= 1) scale = Math.max(1, Math.floor(fitScale));
  const outW = Math.max(1, Math.round(logoMeta.width * scale));
  const outH = Math.max(1, Math.round(logoMeta.height * scale));
  const buf = await sharp(logoPath)
    .ensureAlpha()
    .resize(outW, outH, {
      fit: 'fill',
      kernel: pixelArt ? sharp.kernel.nearest : sharp.kernel.lanczos3,
    })
    .png()
    .toBuffer();
  const left = Math.round((targetW - outW) / 2);
  const top = Math.round((targetH - outH) / 2);
  return {
    buffer: buf,
    rect: { left, top, width: outW, height: outH },
    scaleX: outW / logoMeta.width,
    scaleY: outH / logoMeta.height,
    integerStep: pixelArt && fitScale >= 1 ? scale : null,
  };
}

function pngMetadataEntries(meta) {
  const entries = {};
  if (meta.generated) {
    entries['OGM-Generated'] = 'true';
    if (meta.generation?.tool) entries['OGM-Generator'] = String(meta.generation.tool);
    if (meta.generation?.model) entries['OGM-Model'] = String(meta.generation.model);
  }
  const licenses = (meta.sources ?? []).map((s) => s.license).filter(Boolean);
  if (licenses.length > 0) entries['OGM-License'] = [...new Set(licenses)].join('; ');
  return entries;
}

/** Composite a logo onto a thumbnail and write every real platform card size + card-manifest.json. */
export async function composeCardSet({
  bgPath,
  logoPath,
  outDir,
  pixelArt = false,
  logoInArt = false,
  logoScale = 1,
  meta = {},
}) {
  const sharp = loadSharp();
  const absOut = path.resolve(outDir);
  await mkdir(absOut, { recursive: true });
  const bgMeta = await sharp(bgPath).metadata();
  if (!bgMeta.width || !bgMeta.height) throw new Error(`Invalid background image: ${bgPath}`);
  const logoMeta = logoPath && !logoInArt ? await sharp(logoPath).metadata() : null;
  if (logoPath && !logoInArt && (!logoMeta?.width || !logoMeta?.height)) {
    throw new Error(`Invalid logo image: ${logoPath}`);
  }

  const textEntries = pngMetadataEntries(meta);
  const variants = [];
  for (const spec of CARD_SIZES) {
    const bg = await prepareBackground(bgPath, bgMeta, spec.width, spec.height, pixelArt);
    const overlays = [];
    let logoRecord = null;
    if (logoMeta && logoPath) {
      const logo = await prepareLogo(logoPath, logoMeta, spec.width, spec.height, pixelArt, logoScale);
      overlays.push({ input: logo.buffer, left: logo.rect.left, top: logo.rect.top });
      logoRecord = {
        rect: logo.rect,
        scaleX: logo.scaleX,
        scaleY: logo.scaleY,
        integerStep: logo.integerStep,
      };
    }

    let pipeline = sharp(bg.buffer);
    if (overlays.length > 0) pipeline = pipeline.composite(overlays);
    const filePath = path.join(absOut, spec.file);
    if (spec.format === 'jpeg') {
      await pipeline
        .flatten({ background: CARD_RULES.socialMatteHex })
        .jpeg({ quality: CARD_RULES.socialJpegQuality })
        .toFile(filePath);
    } else {
      let pngBuf = await pipeline.png().toBuffer();
      if (Object.keys(textEntries).length > 0) pngBuf = stampPngText(pngBuf, textEntries);
      await writeFile(filePath, pngBuf);
    }
    variants.push({
      id: spec.id,
      file: spec.file,
      kind: spec.kind,
      format: spec.format,
      width: spec.width,
      height: spec.height,
      bgScaleX: bg.scaleX,
      bgScaleY: bg.scaleY,
      logo: logoRecord,
    });
  }

  const manifest = {
    version: 1,
    pixelArt: Boolean(pixelArt),
    logoInArt: Boolean(logoInArt),
    background: { path: path.resolve(bgPath), width: bgMeta.width, height: bgMeta.height },
    logo:
      logoMeta && logoPath ? { path: path.resolve(logoPath), width: logoMeta.width, height: logoMeta.height } : null,
    sources: meta.sources ?? [],
    generated: Boolean(meta.generated),
    generation: meta.generation ?? null,
    private: Boolean(meta.private),
    aiMetadataEmbedded: Boolean(meta.generated),
    variants,
  };
  const manifestPath = path.join(absOut, 'card-manifest.json');
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { outDir: absOut, manifestPath, manifest };
}

/** Render up to three candidate cards stacked as real games-list cards inside a 390x844 phone frame. */
export async function renderPhoneReviewSheet({ choices, outPath }) {
  if (!choices.length || choices.length > 3) {
    throw new Error(`Phone review card accepts 1 to 3 choices, got ${choices.length}`);
  }
  const sharp = loadSharp();
  const phoneW = 390;
  const phoneH = 844;
  const pad = 14;
  const gap = 14;
  const topBar = 64;
  const cardW = phoneW - pad * 2;
  const cardH = Math.round((cardW * 9) / 16);
  const headerSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${phoneW}" height="${topBar}">` +
      `<rect width="${phoneW}" height="${topBar}" fill="#111520"/>` +
      `<text x="16" y="42" fill="#f5f7fb" font-family="sans-serif" font-size="18" font-weight="700">Games</text>` +
      `<text x="${phoneW - 16}" y="42" text-anchor="end" fill="#9aa5b8" font-family="sans-serif" font-size="12">` +
      `${escapeXml(`${choices.length} choices`)}</text></svg>`,
  );
  const maskSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${cardW}" height="${cardH}">` +
      `<rect width="${cardW}" height="${cardH}" rx="20" ry="20" fill="#ffffff"/></svg>`,
  );
  const composites = [{ input: headerSvg, left: 0, top: 0 }];

  for (let i = 0; i < choices.length; i += 1) {
    const label = String.fromCharCode(65 + i);
    const cardRaw = await sharp(choices[i]).ensureAlpha().resize(cardW, cardH, { fit: 'cover' }).png().toBuffer();
    const rounded = await sharp(cardRaw)
      .composite([{ input: maskSvg, blend: 'dest-in' }])
      .png()
      .toBuffer();
    const badgeSvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="58" height="24">` +
        `<rect width="58" height="24" rx="12" fill="#c084fc"/>` +
        `<text x="29" y="16" text-anchor="middle" fill="#111520" font-family="sans-serif" font-size="12" font-weight="800">` +
        `Opt ${label}</text></svg>`,
    );
    const y = topBar + pad + i * (cardH + gap);
    composites.push({ input: rounded, left: pad, top: y });
    composites.push({ input: badgeSvg, left: pad + 10, top: y + 10 });
  }

  await mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
  await sharp({
    create: { width: phoneW, height: phoneH, channels: 4, background: { r: 14, g: 17, b: 24, alpha: 1 } },
  })
    .composite(composites)
    .png()
    .toFile(outPath);
  return { outPath, width: phoneW, height: phoneH, count: choices.length };
}

async function main() {
  const { values } = parseArgs({
    options: {
      bg: { type: 'string' },
      logo: { type: 'string' },
      'out-dir': { type: 'string' },
      meta: { type: 'string' },
      'pixel-art': { type: 'boolean', default: false },
      'logo-in-art': { type: 'boolean', default: false },
      'logo-scale': { type: 'string', default: '1' },
      'phone-review': { type: 'string' },
      out: { type: 'string' },
    },
  });

  if (values['phone-review']) {
    if (!values.out) {
      console.error('Usage: compose-card.mjs --phone-review a.png,b.png,c.png --out phone-review.png');
      process.exit(2);
    }
    const choices = values['phone-review']
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const review = await renderPhoneReviewSheet({ choices, outPath: values.out });
    console.log(JSON.stringify(review));
    return;
  }

  if (!values.bg || !values['out-dir']) {
    console.error('Usage: compose-card.mjs --bg <bg.png> [--logo <logo.png>] --out-dir <dir> [--meta <sources.json>]');
    process.exit(2);
  }
  const meta = values.meta ? JSON.parse(await readFile(values.meta, 'utf8')) : {};
  const result = await composeCardSet({
    bgPath: values.bg,
    logoPath: values.logo,
    outDir: values['out-dir'],
    pixelArt: values['pixel-art'],
    logoInArt: values['logo-in-art'],
    logoScale: Number(values['logo-scale']),
    meta,
  });
  console.log(
    JSON.stringify({ outDir: result.outDir, variants: result.manifest.variants.length, manifest: result.manifestPath }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
