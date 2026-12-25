#!/usr/bin/env node
import console from 'node:console';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { CARD_RULES, CARD_SIZES, loadSharp, readPngText, relativeLuminance } from './lib.mjs';

const SIZE_BY_ID = new Map(CARD_SIZES.map((s) => [s.id, s]));
const UNKNOWN_LICENSE = /^(?:unknown|tbd|todo|none|n\/a|\?)$/iu;

function approxInteger(n) {
  return Number.isFinite(n) && n >= 1 && Math.abs(n - Math.round(n)) <= 1e-6;
}

function rectsOverlap(a, b) {
  return a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top;
}

function maxRgbDiff(data, a, b) {
  return Math.max(
    Math.abs(data[a] - data[b]),
    Math.abs(data[a + 1] - data[b + 1]),
    Math.abs(data[a + 2] - data[b + 2]),
  );
}

function phaseMismatchRate(data, width, height, step, ox, oy, exclude) {
  let mismatched = 0;
  let active = 0;
  const cols = Math.floor((width - ox) / step);
  const rows = Math.floor((height - oy) / step);
  const strideX = Math.max(1, Math.floor(cols / 24));
  const strideY = Math.max(1, Math.floor(rows / 24));
  for (let by = 0; by < rows; by += strideY) {
    for (let bx = 0; bx < cols; bx += strideX) {
      const px = ox + bx * step;
      const py = oy + by * step;
      if (exclude && rectsOverlap({ left: px, top: py, width: step, height: step }, exclude)) continue;
      const refIdx = (py * width + px) * 4;
      let blockDiff = 0;
      for (let dy = 0; dy < step; dy += 1) {
        for (let dx = 0; dx < step; dx += 1) {
          blockDiff = Math.max(blockDiff, maxRgbDiff(data, ((py + dy) * width + (px + dx)) * 4, refIdx));
        }
      }
      let neighborDiff = 0;
      if (px + step < width)
        neighborDiff = Math.max(neighborDiff, maxRgbDiff(data, (py * width + px + step) * 4, refIdx));
      if (py + step < height)
        neighborDiff = Math.max(neighborDiff, maxRgbDiff(data, ((py + step) * width + px) * 4, refIdx));
      if (blockDiff > 12 || neighborDiff > 16) {
        active += 1;
        if (blockDiff > 12) mismatched += 1;
      }
    }
  }
  return active > 0 ? mismatched / active : 0;
}

async function checkPixelHardEdges(filePath, step, excludeRect) {
  const sharp = loadSharp();
  const { data, info } = await sharp(filePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const exclude = excludeRect
    ? {
        left: excludeRect.left - step,
        top: excludeRect.top - step,
        width: excludeRect.width + step * 2,
        height: excludeRect.height + step * 2,
      }
    : null;
  const phaseLimit = step <= 4 ? step : 1;
  let bestRate = 1;
  for (let oy = 0; oy < phaseLimit; oy += 1) {
    for (let ox = 0; ox < phaseLimit; ox += 1) {
      const rate = phaseMismatchRate(data, info.width, info.height, step, ox, oy, exclude);
      if (rate < bestRate) bestRate = rate;
    }
  }
  return bestRate > 0.2;
}

function lumContrast(a, b) {
  const [hi, lo] = a >= b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

async function measureLogoContrast(cardFile, logoFile, rect) {
  const sharp = loadSharp();
  const card = await sharp(cardFile).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const logo = await sharp(logoFile)
    .ensureAlpha()
    .resize(rect.width, rect.height, { fit: 'fill', kernel: sharp.kernel.nearest })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const fgLums = [];
  let bgLumSum = 0;
  let bgN = 0;
  const pad = 6;
  const x0 = Math.max(0, rect.left - pad);
  const y0 = Math.max(0, rect.top - pad);
  const x1 = Math.min(card.info.width, rect.left + rect.width + pad);
  const y1 = Math.min(card.info.height, rect.top + rect.height + pad);

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const ci = (y * card.info.width + x) * 4;
      const lum = relativeLuminance(card.data[ci], card.data[ci + 1], card.data[ci + 2]);
      const lx = x - rect.left;
      const ly = y - rect.top;
      const inside = lx >= 0 && ly >= 0 && lx < rect.width && ly < rect.height;
      const alpha = inside ? logo.data[(ly * rect.width + lx) * 4 + 3] : 0;
      if (alpha >= 200) fgLums.push(lum);
      else if (alpha <= 16) {
        bgLumSum += lum;
        bgN += 1;
      }
    }
  }
  if (fgLums.length === 0 || bgN === 0) return 0;
  fgLums.sort((a, b) => a - b);
  const bgMean = bgLumSum / bgN;
  const p15 = fgLums[Math.floor(fgLums.length * 0.15)];
  const p85 = fgLums[Math.floor(fgLums.length * 0.85)];
  const fgMean = fgLums.reduce((acc, v) => acc + v, 0) / fgLums.length;
  return Math.max(lumContrast(p15, bgMean), lumContrast(p85, bgMean), lumContrast(fgMean, bgMean));
}

async function checkLogoTransparency(logoPath) {
  const sharp = loadSharp();
  const { data, info } = await sharp(logoPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let transparent = 0;
  const total = info.width * info.height;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] <= 16) transparent += 1;
  }
  return transparent / Math.max(1, total) > 0.01;
}

function checkSourcesAndProvenance(manifest, errors, publicCheck) {
  if (!Array.isArray(manifest.sources) || manifest.sources.length === 0) {
    errors.push('sources: missing sources and licence list');
    return;
  }
  let anyGeneratedSource = false;
  for (let i = 0; i < manifest.sources.length; i += 1) {
    const src = manifest.sources[i];
    if (!src?.role || !String(src.role).trim()) errors.push(`sources[${i}]: missing role`);
    if (!src?.origin || !String(src.origin).trim()) errors.push(`sources[${i}]: missing origin`);
    const license = String(src?.license ?? '').trim();
    if (!license || UNKNOWN_LICENSE.test(license)) errors.push(`sources[${i}]: missing or unknown license`);
    if (src?.generated) anyGeneratedSource = true;
    if (publicCheck && /assets-local|private/iu.test(String(src?.origin ?? ''))) {
      errors.push(`sources[${i}]: private path leaked in public card metadata`);
    }
  }
  if (publicCheck && manifest.private) {
    errors.push('privacy: private game card cannot be shipped into a public location');
  }
  if (anyGeneratedSource && !manifest.generated) {
    errors.push('generated: a generated source requires manifest.generated = true');
  }
  if (manifest.generated) {
    if (!manifest.generation?.tool && !manifest.generation?.brokerReceipt) {
      errors.push('generated: missing generation.tool or generation.brokerReceipt');
    }
  }
}

async function checkSmallestCardReadability(cardDir, manifest, smallest, errors) {
  const smallestFile = path.join(cardDir, smallest.file);
  if (manifest.logoInArt) return;
  if (!manifest.logo?.path || !smallest.logo?.rect) {
    errors.push('readability: separate logo missing on tile-phone-portrait');
    return;
  }
  const hasAlpha = await checkLogoTransparency(manifest.logo.path);
  if (!hasAlpha) errors.push('logo: separate logo has no transparent background');

  const rect = smallest.logo.rect;
  const marginX = smallest.width * CARD_RULES.safeMargin;
  const marginY = smallest.height * CARD_RULES.safeMargin;
  if (
    rect.left < marginX - 1 ||
    rect.top < marginY - 1 ||
    rect.left + rect.width > smallest.width - marginX + 1 ||
    rect.top + rect.height > smallest.height - marginY + 1
  ) {
    errors.push('readability: logo leaves 5% safe margin on tile-phone-portrait');
  }
  const cssHeight = rect.height / 2;
  if (cssHeight < CARD_RULES.minTextPx) {
    errors.push(
      `readability: logo height ${cssHeight.toFixed(1)}px CSS on smallest card is below ${CARD_RULES.minTextPx}px`,
    );
  }
  for (const zone of CARD_RULES.badgeZones) {
    const badgeRect = {
      left: zone.x * smallest.width,
      top: zone.y * smallest.height,
      width: zone.w * smallest.width,
      height: zone.h * smallest.height,
    };
    if (rectsOverlap(rect, badgeRect)) {
      errors.push(`readability: logo overlaps ${zone.name} on tile-phone-portrait`);
    }
  }
  const contrast = await measureLogoContrast(smallestFile, manifest.logo.path, rect);
  if (contrast < CARD_RULES.minContrastLarge) {
    errors.push(
      `readability: logo contrast ${contrast.toFixed(2)}:1 on tile-phone-portrait is below ${CARD_RULES.minContrastLarge}:1`,
    );
  }
}

/** Validate a composed game card set against all gm-game-card rules. */
export async function checkCardSet({ dir, manifestPath, publicCheck = false }) {
  const cardDir = path.resolve(dir);
  const resolvedManifest = manifestPath ? path.resolve(manifestPath) : path.join(cardDir, 'card-manifest.json');
  const manifest = JSON.parse(await readFile(resolvedManifest, 'utf8'));
  const sharp = loadSharp();
  const errors = [];

  checkSourcesAndProvenance(manifest, errors, publicCheck);

  const byId = new Map((manifest.variants ?? []).map((v) => [v.id, v]));
  for (const required of CARD_SIZES) {
    if (!byId.has(required.id))
      errors.push(`variants: missing required platform size ${required.id} (${required.width}x${required.height})`);
  }

  for (const variant of manifest.variants ?? []) {
    const file = path.join(cardDir, variant.file);
    let meta;
    try {
      meta = await sharp(file).metadata();
    } catch {
      errors.push(`${variant.file}: missing or unreadable`);
      continue;
    }
    const spec = SIZE_BY_ID.get(variant.id);
    if (spec) {
      const actualRatio = meta.width / meta.height;
      const expectedRatio = spec.width / spec.height;
      if (Math.abs(actualRatio / expectedRatio - 1) > CARD_RULES.maxSlotRatioDelta) {
        errors.push(
          `${variant.file}: ratio ${meta.width}x${meta.height} does not match slot ${spec.width}x${spec.height}`,
        );
      }
    }
    if (Math.abs(variant.bgScaleX / variant.bgScaleY - 1) > CARD_RULES.maxStretchDelta) {
      errors.push(`${variant.file}: background stretched (scaleX=${variant.bgScaleX}, scaleY=${variant.bgScaleY})`);
    }
    if (variant.logo && Math.abs(variant.logo.scaleX / variant.logo.scaleY - 1) > CARD_RULES.maxStretchDelta) {
      errors.push(`${variant.file}: logo stretched (scaleX=${variant.logo.scaleX}, scaleY=${variant.logo.scaleY})`);
    }
    if (manifest.pixelArt) {
      if (!approxInteger(variant.bgScaleX) || !approxInteger(variant.bgScaleY)) {
        errors.push(
          `${variant.file}: pixel art background scale (${variant.bgScaleX}x${variant.bgScaleY}) is not a whole number`,
        );
      } else if (variant.id === 'tile-phone-portrait' && variant.bgScaleX >= 2 && variant.format === 'png') {
        if (await checkPixelHardEdges(file, Math.round(variant.bgScaleX), variant.logo?.rect ?? null)) {
          errors.push(`${variant.file}: pixel art output appears blurred instead of hard-edged`);
        }
      }
      if (
        variant.logo &&
        variant.logo.scaleX >= 1 &&
        (!approxInteger(variant.logo.scaleX) || !approxInteger(variant.logo.scaleY))
      ) {
        errors.push(`${variant.file}: pixel art logo upscale (${variant.logo.scaleX}) is not a whole number`);
      }
    }
    if (manifest.generated && variant.format === 'png') {
      const text = readPngText(await readFile(file));
      if (text['OGM-Generated'] !== 'true') {
        errors.push(`${variant.file}: generated PNG is missing OGM-Generated=true metadata chunk`);
      }
    }
  }

  const smallest = byId.get('tile-phone-portrait');
  if (smallest) await checkSmallestCardReadability(cardDir, manifest, smallest, errors);

  return { ok: errors.length === 0, errors, checkedVariants: (manifest.variants ?? []).length };
}

async function main() {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string' },
      manifest: { type: 'string' },
      'public-check': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
  });
  if (!values.dir) {
    console.error('Usage: check-card.mjs --dir <card-dir> [--manifest <card-manifest.json>] [--public-check] [--json]');
    process.exit(2);
  }
  const report = await checkCardSet({
    dir: values.dir,
    manifestPath: values.manifest,
    publicCheck: values['public-check'],
  });
  if (values.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.ok) {
    console.log(`PASS: ${report.checkedVariants} platform card variants verified`);
  } else {
    for (const err of report.errors) console.error(`FAIL: ${err}`);
  }
  if (!report.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
