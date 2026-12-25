import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { IMAGE_SLOTS, VIEWPORTS } from '@ogm/contracts';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { COMMANDS_DIR, checkSkill, loadCommands } from '../src/cli.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SKILL_DIR = resolve(ROOT, 'skills/gm-game-card');
const SKILL_FILE = resolve(SKILL_DIR, 'SKILL.md');

function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), 'utf8');
}

describe('gm-game-card skill contract', () => {
  it('stays short, names only real gm commands, and links only existing files', async () => {
    const text = read('skills/gm-game-card/SKILL.md');
    const commands = new Set((await loadCommands(COMMANDS_DIR)).keys());

    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(120);
    expect(text).toMatch(/^---\nname: gm-game-card\ndescription: Load for /);
    expect(checkSkill(SKILL_FILE, { commands, sdkExports: {} })).toEqual({ commands: [], sdk: [] });
    for (const match of text.matchAll(/\]\(([^)#]+\.md)(#[^)]*)?\)/g)) {
      expect(existsSync(resolve(SKILL_DIR, match[1]!)), match[1]!).toBe(true);
    }
  }, 300_000);

  it('is indexed in gm-core and referenced by sibling skills without doubled thumbnail rules', () => {
    expect(read('skills/gm-core/SKILL.md')).toContain('| gm-game-card |');
    for (const file of [
      'skills/gm-image-mock/SKILL.md',
      'skills/gm-design-mock/SKILL.md',
      'skills/gm-asset-showcase/SKILL.md',
      'skills/gm-import-game/SKILL.md',
      'skills/gm-new-game/SKILL.md',
      'skills/gm-new-game/references/game-media.md',
      'skills/gm-new-game/references/planning.md',
      'skills/gm-new-game/references/build-order-template.md',
    ]) {
      expect(read(file), file).toContain('gm-game-card');
    }
  });

  it('uses real platform card dimensions from @ogm/contracts and display-images', async () => {
    const libUrl = new URL('../../../skills/gm-game-card/scripts/lib.mjs', import.meta.url);
    const { CARD_SIZES } = (await import(libUrl.href)) as {
      CARD_SIZES: Array<{ id: string; width: number; height: number; format: string }>;
    };
    const byId = new Map(CARD_SIZES.map((s) => [s.id, s]));

    expect(byId.get('tile-phone-portrait')).toMatchObject({
      width: Math.round(IMAGE_SLOTS.tile.display['phone-portrait'].width * 2),
      height: Math.round(IMAGE_SLOTS.tile.display['phone-portrait'].height * 2),
    });
    expect(byId.get('tile-desktop')).toMatchObject({
      width: Math.round(IMAGE_SLOTS.tile.display.desktop.width * 2),
      height: Math.round(IMAGE_SLOTS.tile.display.desktop.height * 2),
    });
    for (const [id, box] of Object.entries(VIEWPORTS)) {
      expect(byId.get(id), id).toMatchObject({ width: box.width, height: box.height });
    }
    expect(byId.get('link-preview')).toMatchObject({ width: 1200, height: 630, format: 'jpeg' });
  });

  it('keeps edited sibling skills valid with real gm commands and existing links', async () => {
    const commands = new Set((await loadCommands(COMMANDS_DIR)).keys());
    for (const rel of ['skills/gm-image-mock/SKILL.md', 'skills/gm-design-mock/SKILL.md']) {
      const abs = resolve(ROOT, rel);
      const text = readFileSync(abs, 'utf8');
      expect(checkSkill(abs, { commands, sdkExports: {} }), rel).toEqual({ commands: [], sdk: [] });
      for (const match of text.matchAll(/\]\(([^)#]+\.md)(#[^)]*)?\)/g)) {
        if (!match[1]!.startsWith('http')) {
          expect(existsSync(resolve(dirname(abs), match[1]!)), `${rel} -> ${match[1]!}`).toBe(true);
        }
      }
    }
  }, 300_000);
});

async function writeSyntheticGameRepo(repo: string): Promise<{ rawLogo: string; mapPath: string }> {
  mkdirSync(join(repo, 'art'), { recursive: true });
  mkdirSync(join(repo, 'maps'), { recursive: true });
  const rawLogo = join(repo, 'art/game-logo.png');
  await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="72">' +
        '<rect width="160" height="72" fill="#ffffff"/>' +
        '<rect x="20" y="16" width="120" height="40" rx="8" fill="#102038" stroke="#f6c945" stroke-width="4"/>' +
        '</svg>',
    ),
  )
    .png()
    .toFile(rawLogo);
  const tile = Buffer.alloc(16 * 16 * 4);
  for (let i = 0; i < tile.length; i += 4) {
    tile[i] = 24;
    tile[i + 1] = 48;
    tile[i + 2] = 72;
    tile[i + 3] = 255;
  }
  await sharp(tile, { raw: { width: 16, height: 16, channels: 4 } })
    .png()
    .toFile(join(repo, 'maps/tiles.png'));
  const mapPath = join(repo, 'maps/world.tmx');
  writeFileSync(
    mapPath,
    '<map orientation="orthogonal" width="12" height="7" tilewidth="16" tileheight="16">' +
      '<tileset firstgid="1" name="t" tilewidth="16" tileheight="16" tilecount="1" columns="1">' +
      '<image source="tiles.png" width="16" height="16"/></tileset>' +
      `<layer name="g" width="12" height="7"><data encoding="csv">${new Array(84).fill(1).join(',')}</data></layer></map>`,
  );
  return { rawLogo, mapPath };
}

describe('gm-game-card scripts pipeline', () => {
  it('runs find-assets, render-tiled, trim-logo, compose-card and check-card on synthetic fixtures', async () => {
    const scriptsBase = new URL('../../../skills/gm-game-card/scripts/', import.meta.url);
    const { buildContactSheet } = (await import(new URL('find-assets.mjs', scriptsBase).href)) as {
      buildContactSheet: (opts: { repoDir: string; outPath: string }) => Promise<{ logos: unknown[]; maps: unknown[] }>;
    };
    const { renderTiledMap } = (await import(new URL('render-tiled.mjs', scriptsBase).href)) as {
      renderTiledMap: (opts: {
        mapPath: string;
        outPath: string;
        scale: number;
      }) => Promise<{ width: number; height: number }>;
    };
    const { trimLogo } = (await import(new URL('trim-logo.mjs', scriptsBase).href)) as {
      trimLogo: (opts: { inPath: string; outPath: string }) => Promise<{ width: number; height: number }>;
    };
    const { composeCardSet, renderPhoneReviewSheet } = (await import(
      new URL('compose-card.mjs', scriptsBase).href
    )) as {
      composeCardSet: (opts: Record<string, unknown>) => Promise<{ manifest: { variants: unknown[] } }>;
      renderPhoneReviewSheet: (opts: {
        choices: string[];
        outPath: string;
      }) => Promise<{ width: number; height: number }>;
    };
    const { checkCardSet } = (await import(new URL('check-card.mjs', scriptsBase).href)) as {
      checkCardSet: (opts: { dir: string; publicCheck: boolean }) => Promise<{ ok: boolean; errors: string[] }>;
    };

    const dir = mkdtempSync(join(tmpdir(), 'gm-game-card-e2e-'));
    try {
      const repo = join(dir, 'repo');
      const { rawLogo, mapPath } = await writeSyntheticGameRepo(repo);
      const sheet = await buildContactSheet({ repoDir: repo, outPath: join(dir, 'sheet.png') });
      expect(sheet.logos).toHaveLength(1);
      expect(sheet.maps).toHaveLength(1);

      const mapOut = join(dir, 'map.png');
      expect(await renderTiledMap({ mapPath, outPath: mapOut, scale: 2 })).toMatchObject({ width: 384, height: 224 });

      const logoOut = join(dir, 'logo.png');
      const trimmed = await trimLogo({ inPath: rawLogo, outPath: logoOut });
      expect(trimmed.width).toBeLessThan(140);
      expect(trimmed.height).toBeLessThan(56);

      const cardDir = join(dir, 'card');
      const composed = await composeCardSet({
        bgPath: mapOut,
        logoPath: logoOut,
        outDir: cardDir,
        pixelArt: true,
        meta: {
          generated: false,
          sources: [
            { role: 'background', origin: 'maps/world.tmx', license: 'CC0-1.0', generated: false },
            { role: 'logo', origin: 'art/game-logo.png', license: 'CC0-1.0', generated: false },
          ],
        },
      });
      expect(composed.manifest.variants.length).toBeGreaterThanOrEqual(15);

      const thumb = join(cardDir, 'thumbnail.png');
      expect(
        await renderPhoneReviewSheet({ choices: [thumb, thumb, thumb], outPath: join(dir, 'review.png') }),
      ).toMatchObject({
        width: 390,
        height: 844,
      });
      expect(await checkCardSet({ dir: cardDir, publicCheck: true })).toEqual({
        ok: true,
        errors: [],
        checkedVariants: composed.manifest.variants.length,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
