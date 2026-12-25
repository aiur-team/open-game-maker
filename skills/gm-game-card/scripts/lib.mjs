import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import { crc32 } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/**
 * Real platform sizes taken directly from the repository:
 * - packages/contracts/src/image-slots.ts (VIEWPORTS, IMAGE_SLOTS.tile.display, IMAGE_RULES)
 * - packages/gm-cli/src/image-compose.ts (2x raster output for layered slots)
 * - services/api/src/builds/display-images.ts (WIDTHS = [320, 640, 960, 1440, 2048], SOCIAL_IMAGE = 1200x630)
 * - apps/web/src/routes/games/Cover.tsx & games-list.css (16:9 tiles, 640px hero, logo slot & badges)
 */
export const CARD_SIZES = [
  { id: 'thumbnail', file: 'thumbnail.png', width: 1440, height: 810, format: 'png', kind: 'master' },
  { id: 'tile-phone-portrait', file: 'tile-phone-portrait.png', width: 351, height: 197, format: 'png', kind: 'tile' },
  {
    id: 'tile-phone-landscape',
    file: 'tile-phone-landscape.png',
    width: 422,
    height: 237,
    format: 'png',
    kind: 'tile',
  },
  {
    id: 'tile-tablet-portrait',
    file: 'tile-tablet-portrait.png',
    width: 410,
    height: 231,
    format: 'png',
    kind: 'tile',
  },
  {
    id: 'tile-tablet-landscape',
    file: 'tile-tablet-landscape.png',
    width: 480,
    height: 270,
    format: 'png',
    kind: 'tile',
  },
  { id: 'tile-desktop', file: 'tile-desktop.png', width: 480, height: 270, format: 'png', kind: 'tile' },
  { id: 'list-320', file: 'list-320.png', width: 320, height: 180, format: 'png', kind: 'list' },
  { id: 'list-640', file: 'list-640.png', width: 640, height: 360, format: 'png', kind: 'list' },
  { id: 'list-960', file: 'list-960.png', width: 960, height: 540, format: 'png', kind: 'list' },
  { id: 'phone-portrait', file: 'phone-portrait.png', width: 390, height: 844, format: 'png', kind: 'viewport' },
  { id: 'phone-landscape', file: 'phone-landscape.png', width: 844, height: 390, format: 'png', kind: 'viewport' },
  { id: 'tablet-portrait', file: 'tablet-portrait.png', width: 820, height: 1180, format: 'png', kind: 'viewport' },
  { id: 'tablet-landscape', file: 'tablet-landscape.png', width: 1180, height: 820, format: 'png', kind: 'viewport' },
  { id: 'desktop', file: 'desktop.png', width: 1920, height: 1080, format: 'png', kind: 'viewport' },
  { id: 'link-preview', file: 'link-preview.jpg', width: 1200, height: 630, format: 'jpeg', kind: 'social' },
];

export const CARD_RULES = {
  safeMargin: 0.05,
  minTextPx: 16,
  minContrastLarge: 3,
  maxStretchDelta: 0.02,
  maxSlotRatioDelta: 0.01,
  socialMatteHex: '#282828',
  socialJpegQuality: 85,
  // games-list.css: --logo-top: 9%; --logo-bottom: 9%; left: 10%; width: 80%
  logoSlot: { left: 0.1, top: 0.09, width: 0.8, height: 0.82 },
  // Centred safe box inside logoSlot that clears all corner badges on every aspect ratio
  logoSafeBox: { width: 0.72, height: 0.5 },
  // games-list.css badges at phone-portrait card scale
  badgeZones: [
    { name: 'new-badge', x: 0, y: 0, w: 0.2, h: 0.2 },
    { name: 'close-button', x: 0.84, y: 0, w: 0.16, h: 0.24 },
    { name: 'build-chip', x: 0.68, y: 0.82, w: 0.32, h: 0.18 },
  ],
};

let cachedSharp;

/** Resolve sharp from the workspace without adding any new dependency. */
export function loadSharp() {
  if (cachedSharp) return cachedSharp;
  const bases = [
    import.meta.url,
    new URL('../../../packages/gm-cli/package.json', import.meta.url),
    new URL('../../../packages/asset-cards/package.json', import.meta.url),
    new URL('../../../apps/web/package.json', import.meta.url),
    path.join(process.cwd(), 'package.json'),
  ];
  for (const base of bases) {
    try {
      const req = createRequire(base);
      cachedSharp = req('sharp');
      return cachedSharp;
    } catch {
      // Try next workspace location.
    }
  }
  throw new Error('Could not resolve sharp from workspace packages');
}

export function relativeLuminance(r, g, b) {
  const channel = (v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastBetweenRgb(a, b) {
  const la = relativeLuminance(a[0], a[1], a[2]);
  const lb = relativeLuminance(b[0], b[1], b[2]);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

export function escapeXml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function makeTextChunk(keyword, value) {
  const data = Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0]), Buffer.from(String(value), 'latin1')]);
  const type = Buffer.from('tEXt', 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([type, data])) >>> 0, 0);
  return Buffer.concat([len, type, data, crcBuf]);
}

/** Insert PNG tEXt chunks right before IEND so provenance/AI markers live in the PNG bytes. */
export function stampPngText(pngBuffer, entries) {
  if (!pngBuffer.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('Not a PNG buffer');
  const chunks = Object.entries(entries)
    .filter(([, v]) => v !== undefined && v !== null && String(v).length > 0)
    .map(([k, v]) => makeTextChunk(k, v));
  if (chunks.length === 0) return pngBuffer;
  let offset = 8;
  while (offset + 12 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IEND') {
      return Buffer.concat([pngBuffer.subarray(0, offset), ...chunks, pngBuffer.subarray(offset)]);
    }
    offset += 12 + length;
  }
  throw new Error('PNG missing IEND chunk');
}

/** Read all PNG tEXt chunks into a plain key-value object. */
export function readPngText(pngBuffer) {
  if (!pngBuffer.subarray(0, 8).equals(PNG_SIGNATURE)) return {};
  const result = {};
  let offset = 8;
  while (offset + 12 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > pngBuffer.length) break;
    if (type === 'tEXt') {
      const sep = pngBuffer.indexOf(0, dataStart);
      if (sep > dataStart && sep < dataEnd) {
        const key = pngBuffer.subarray(dataStart, sep).toString('latin1');
        const val = pngBuffer.subarray(sep + 1, dataEnd).toString('latin1');
        result[key] = val;
      }
    }
    if (type === 'IEND') break;
    offset = dataEnd + 4;
  }
  return result;
}
