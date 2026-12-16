import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import sharp from 'sharp';

import { commitInventory, emptyLibrary } from './assets-fixture.js';
import { tempDir } from './helpers.js';

export const markerId = 't3:portable-signals/image/marker';
export const markerPack = 'original-signals-fixture';

export async function portableFixture(options: { privateAsset?: boolean; rom?: boolean } = {}) {
  const cwd = tempDir('gm-portable-fixture-');
  const rom = { system: 'gba', file: 'rom/fixture cart.gba', sram: 'srm' };
  const write = async (path: string, bytes: string | Buffer) => {
    const target = join(cwd, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  };
  const json = (path: string, value: unknown) => write(path, JSON.stringify(value));
  const icon = await sharp({ create: { width: 12, height: 12, channels: 4, background: '#8fdcff' } })
    .png()
    .toBuffer();
  const desktop = await sharp({ create: { width: 24, height: 24, channels: 4, background: '#ff5522' } })
    .png()
    .toBuffer();
  const staleMini = await sharp({ create: { width: 12, height: 12, channels: 4, background: '#ff5522' } })
    .png()
    .toBuffer();
  const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
  const miniName = `${sha(staleMini)}.png`;
  const desktopName = `${sha(desktop)}.png`;
  const miniUrl = `/a/${miniName}`;
  const desktopUrl = `/a/${desktopName}`;
  const assetPath = 'assets/images/marker.png';
  await write('public/media/icon.png', icon);
  const manifest = {
    id: 'portable-signals',
    sdk: '^1.0.0',
    title: 'Portable Signals',
    inputs: { actions: { confirm: 'button' } },
    presentation: { orientation: 'landscape', minLogical: { w: 320, h: 240 }, fit: 'fixed' },
    view: 'topdown',
    dimension: '2d',
    capabilities: [],
    palette: { categories: [], items: [] },
    tools: [],
    gizmos: {},
    saves: false,
    saveSchema: 1,
    overrides: { aliases: {}, retired: [] },
    portable: {
      standard: 1,
      targets: ['mini'],
      ...(options.rom
        ? { kind: 'rom', rom }
        : {
            requires: ['canvas2d-subset'],
            entries: { mini: { entry: 'src/main.mini.js', requires: ['canvas2d-subset'] } },
            render: { default: { api: 'canvas2d-subset', logical: { w: 320, h: 240 }, fit: 'integer' } },
            pad: { confirm: 'south' },
            offlineModes: ['solo'],
          }),
    },
  };
  await json('gm.manifest.json', manifest);
  await json('assets.lock.json', {
    version: 1,
    family: 'pixel-art',
    pov: 'topdown',
    assets: options.rom
      ? []
      : [
          {
            id: markerId,
            sha256: sha(icon),
            path: assetPath,
            source: 'vendored',
            license: 'CC0-1.0',
            rights: {
              uses: ['in-game'],
              audience: options.privateAsset ? 'private' : 'public',
              redistribution: 'free',
              attribution: null,
            },
            credit: {
              pack: markerPack,
              title: 'Portable Signals fixture assets',
              licenseSource: 'Original test fixture under CC0',
              attribution: 'OGM contributors',
              source: { label: 'Local original fixture' },
            },
            added: '2026-12-12',
          },
        ],
  });
  const cart = Buffer.alloc(options.rom ? 8 * 1024 * 1024 : 0, 0x21);
  const save = Buffer.alloc(32_768, 0x7b);
  if (options.rom) {
    await write(rom.file, cart);
    await write(`${rom.file.slice(0, -4)}.srm`, save);
  } else {
    await write(assetPath, icon);
    await write(`public/a/${miniName}`, staleMini);
    await write(`public/a/${desktopName}`, desktop);
    await write(
      'src/main.mini.js',
      `
import manifest from '../public/assets/manifest.json';
globalThis.state = { ticks: 0, marker: manifest.assets[${JSON.stringify(markerId)}].file.mini };
globalThis.tick = () => {
  globalThis.state.ticks++;
  const surface = globalThis.canvas?.getContext('2d');
  if (surface) {
    surface.fillStyle = '#142236';
    surface.fillRect(0, 0, 320, 240);
    surface.fillStyle = '#8fdcff';
    surface.fillRect(20 + globalThis.state.ticks, 100, 42, 24);
  }
};
`,
    );
    await json('public/assets/manifest.json', {
      version: 1,
      minor: 1,
      tiers: ['desktop', 'mini'],
      files: {
        [miniUrl]: { bytes: staleMini.length, decoders: [] },
        [desktopUrl]: { bytes: desktop.length, decoders: [] },
      },
      assets: {
        [markerId]: {
          file: { mini: miniUrl, desktop: desktopUrl },
          license: { id: 'CC0-1.0', use: 'any' },
        },
      },
    });
    const totals = (bytes: number) => ({
      boot: { bytes, files: bytes ? 1 : 0 },
      ready: { bytes: 0, files: 0 },
      stream: { bytes: 0, files: 0 },
    });
    await json('public/assets/cache-plan.json', {
      version: 1,
      gameId: manifest.id,
      buildId: '',
      built: '2026-12-12T00:00:00.000Z',
      sdkVersion: manifest.sdk,
      tiers: ['desktop', 'mini'],
      entries: [
        {
          sha256: sha(staleMini),
          url: miniUrl,
          bytes: staleMini.length,
          kind: 'sprite',
          phase: 'boot',
          tiers: ['mini'],
          ids: [markerId],
        },
        {
          sha256: sha(desktop),
          url: desktopUrl,
          bytes: desktop.length,
          kind: 'sprite',
          phase: 'boot',
          tiers: ['desktop'],
          ids: [markerId],
        },
      ],
      totals: { desktop: totals(desktop.length), mobile: totals(0), low: totals(0), mini: totals(staleMini.length) },
    });
    await json('public/assets/budget-report.json', [
      {
        profile: 'mini',
        tier: 'mini',
        bundleBytes: staleMini.length,
        bootBytes: staleMini.length,
        limits: { bundle: 25_165_824, boot: 2_097_152 },
        exceeded: [],
      },
    ]);
    await commitInventory(cwd, emptyLibrary());
  }
  return { cwd, manifest, miniName, desktopName, icon, staleMini, cart, save };
}
