import { access, writeFile } from 'node:fs/promises';
import { dirname, join, parse } from 'node:path';

import sharp from 'sharp';

import type { ResolvedCard } from './types.js';

export const SHEET_MAX = 24;
export const COLLECTION_MAX = 120;
const HEADER = 40;
const CELL = 256;
const LABEL = 28;
const COLUMNS = 6;

function escapeXml(text: string): string {
  return text.replace(/[<>&'"]/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** `t1:kenney-mini-dungeon/character-orc@2.0` → `character-orc`. */
export function labelOf(id: string): string {
  return (id.split('/').at(-1) ?? id).replace(/^t\d:/, '').replace(/@.*$/, '');
}

async function previewPath(root: string, card: ResolvedCard): Promise<string | null> {
  for (const key of [card.previews?.thumb, card.previews?.sheet]) {
    if (!key) continue;
    const path = join(root, key);
    try {
      await access(path);
      return path;
    } catch {
      continue;
    }
  }
  return null;
}

function numberBadge(n: number): Buffer {
  const width = 14 + String(n).length * 13;
  return Buffer.from(
    `<svg width="${width}" height="30"><rect width="100%" height="100%" rx="4" fill="#111111" fill-opacity="0.85"/>` +
      `<text x="7" y="22" font-family="sans-serif" font-size="20" font-weight="700" fill="#ffffff">${n}</text></svg>`,
  );
}

async function cell(root: string, card: ResolvedCard, n?: number): Promise<Buffer> {
  const isAiGenerated = card.generation?.method === 'ai';
  const ai = isAiGenerated
    ? `<rect x="218" y="4" width="32" height="20" rx="3" fill="#ffcf66"/>` +
      `<text x="225" y="19" font-family="sans-serif" font-size="13" font-weight="700" fill="#17141f">AI</text>`
    : '';
  const label = Buffer.from(
    `<svg width="${CELL}" height="${LABEL}"><rect width="100%" height="100%" fill="#202020"/>` +
      `<text x="6" y="19" font-family="sans-serif" font-size="15" fill="#f0f0f0">${escapeXml(labelOf(card.id).slice(0, isAiGenerated ? 24 : 30))}</text>${ai}</svg>`,
  );
  const path = await previewPath(root, card);
  const image = path
    ? await sharp(path).resize(CELL, CELL, { fit: 'contain', background: '#3a3a3a' }).png().toBuffer()
    : await sharp({ create: { width: CELL, height: CELL, channels: 3, background: '#808080' } })
        .png()
        .toBuffer();
  return sharp({ create: { width: CELL, height: CELL + LABEL, channels: 3, background: '#3a3a3a' } })
    .composite([
      { input: image, top: 0, left: 0 },
      { input: label, top: CELL, left: 0 },
      ...(n === undefined ? [] : [{ input: numberBadge(n), top: 4, left: 4 }]),
    ])
    .png()
    .toBuffer();
}

/** Grid of existing preview images, one labelled cell per card (grey when a card has no preview), written as PNG. */
export async function writeSheet(root: string, cards: ResolvedCard[], out: string): Promise<{ cells: number }> {
  const chosen = cards.slice(0, SHEET_MAX);
  const columns = Math.min(COLUMNS, chosen.length);
  const rows = Math.ceil(chosen.length / columns);
  const cells = await Promise.all(chosen.map((card) => cell(root, card)));
  await sharp({
    create: { width: columns * CELL, height: rows * (CELL + LABEL), channels: 3, background: '#3a3a3a' },
  })
    .composite(
      cells.map((input, i) => ({ input, left: (i % columns) * CELL, top: Math.floor(i / columns) * (CELL + LABEL) })),
    )
    .png()
    .toFile(out);
  return { cells: chosen.length };
}

export type CollectionGroup = { file: string; pack: string; type: string; items: { n: number; id: string }[] };

/** `t1:kaykit-adventurers@2.0` → `kaykit-adventurers`. */
function packOf(card: ResolvedCard): string {
  const source = card.collection ?? card.id.split('/')[0] ?? card.id;
  return source.replace(/^t\d:/, '').replace(/@.*$/, '');
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'asset'
  );
}

/**
 * Numbered collection review format (Kevin 2026-11-26): one image per pack and type, every item numbered from 1, so the
 * creator approves a whole collection and names exceptions by number. Writes `<out stem>-<pack>-<type>.png` per group
 * beside `out`, and `<out stem>.json` mapping each number back to its card id.
 */
export async function writeCollectionSheets(
  root: string,
  cards: ResolvedCard[],
  out: string,
  options: { type?: string } = {},
): Promise<{ legend: string; groups: CollectionGroup[] }> {
  const stem = parse(out).name;
  const dir = dirname(out);
  const grouped = new Map<string, { pack: string; type: string; cards: ResolvedCard[] }>();
  for (const card of cards.slice(0, COLLECTION_MAX)) {
    const pack = packOf(card);
    const type = options.type ?? card.subkind ?? card.kind ?? 'asset';
    const key = `${slug(pack)}-${slug(type)}`;
    const group = grouped.get(key) ?? { pack, type, cards: [] };
    group.cards.push(card);
    grouped.set(key, group);
  }
  const groups: CollectionGroup[] = [];
  for (const [key, group] of grouped) {
    const file = join(dir, `${stem}-${key}.png`);
    const columns = Math.min(COLUMNS, group.cards.length);
    const width = Math.max(columns * CELL, 2 * CELL);
    const rows = Math.ceil(group.cards.length / columns);
    const cells = await Promise.all(group.cards.map((card, i) => cell(root, card, i + 1)));
    const title = `${group.pack} · ${group.type} · ${group.cards.length} item${group.cards.length === 1 ? '' : 's'}`;
    const header = Buffer.from(
      `<svg width="${width}" height="${HEADER}"><rect width="100%" height="100%" fill="#111111"/>` +
        `<text x="10" y="27" font-family="sans-serif" font-size="20" font-weight="700" fill="#f0f0f0">${escapeXml(title)}</text></svg>`,
    );
    await sharp({
      create: { width, height: HEADER + rows * (CELL + LABEL), channels: 3, background: '#3a3a3a' },
    })
      .composite([
        { input: header, left: 0, top: 0 },
        ...cells.map((input, i) => ({
          input,
          left: (i % columns) * CELL,
          top: HEADER + Math.floor(i / columns) * (CELL + LABEL),
        })),
      ])
      .png()
      .toFile(file);
    groups.push({
      file,
      pack: group.pack,
      type: group.type,
      items: group.cards.map((card, i) => ({ n: i + 1, id: card.id })),
    });
  }
  const legend = join(dir, `${stem}.json`);
  await writeFile(legend, `${JSON.stringify({ groups }, null, 2)}\n`);
  return { legend, groups };
}
