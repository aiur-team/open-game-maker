import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, copyFile, cp, mkdir, readFile, rename, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import {
  HANDHELD_FIRMWARES,
  MINI_PAK_HARD_MAX_BYTES,
  type HandheldGameStamp,
  type OgmPakManifest,
} from '@ogm/contracts/handheld';

import { ZipReader } from '../src/assets-export/zip-read.js';
import {
  buildLayout,
  copyLayout,
  finishLayout,
  FIRMWARE_LAYOUTS,
  PAIR_FILE,
  SD_MANIFEST,
  zipLayout,
} from '../src/handheld/layout.js';
import { validateLayout } from '../src/handheld/validate.js';
import { packPak } from '../src/handheld/pack.js';
import { gm, tempDir } from './helpers.js';

const buildId = `b_${'0'.repeat(26)}`;
const gameId = 'g_00000000-0000-4000-8000-000000000000';
const installedAt = '2026-12-12T00:00:00.000Z';
const syntheticPair = Buffer.from(
  JSON.stringify({
    v: 1,
    claimToken: `ogp1.fixture.${'a'.repeat(43)}`,
    apiBase: 'https://example.invalid',
    expiresAt: '2030-01-01T00:00:00.000Z',
    account: 'Fixture account',
  }),
);
const bundleFixture = fileURLToPath(new URL('./fixtures/handheld/bundle-mini/', import.meta.url));
// eslint-disable-next-line no-restricted-properties -- These opt-in smoke fixtures are outside runtime configuration.
const { OGMRT_ARMHF_BIN: armBinary, OGM_HX21_ARM_IMAGE: armImage } = process.env;
const armSmokeUnavailable =
  !armBinary || !armImage
    ? 'requires OGMRT_ARMHF_BIN and a local OGM_HX21_ARM_IMAGE'
    : spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 5_000 }).status === 0
      ? undefined
      : 'Docker daemon unavailable';

async function put(root: string, path: string, contents: string | Uint8Array): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), contents);
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function elf(machine = 0x28): Buffer {
  const bytes = Buffer.alloc(52);
  bytes.writeUInt32BE(0x7f454c46, 0);
  bytes[4] = 1;
  bytes[5] = 1;
  bytes.writeUInt16LE(machine, 18);
  return bytes;
}

async function fixture(kind: 'ogm' | 'rom') {
  const root = tempDir('handheld-layout-');
  const player = join(root, 'player');
  const dir = join(root, 'pak');
  const icon = await sharp({ create: { width: 2, height: 2, channels: 4, background: '#117744' } })
    .png()
    .toBuffer();
  const payload = new Map([
    ['portable.json', Buffer.from('{}')],
    ['credits.json', Buffer.from('{}')],
    ['media/icon.png', icon],
    ...(kind === 'ogm'
      ? [['game.js', Buffer.from('void 0;')] as const]
      : [['sample.gba', Buffer.alloc(1024, 1)] as const, ['sample.srm', Buffer.alloc(32_768, 5)] as const]),
  ]);
  for (const [path, bytes] of payload) await put(dir, path, bytes);
  const title = kind === 'ogm' ? 'Dot Chase' : 'Test: ROM?';
  const slug = kind === 'ogm' ? 'dot-chase' : 'test-rom';
  const common = {
    v: 1 as const,
    slug,
    title,
    profile: 'mini' as const,
    standard: 1 as const,
    sdk: '^1.0.0',
    icon: 'media/icon.png',
    sizeBytes: [...payload.values()].reduce((sum, bytes) => sum + bytes.length, 0),
    scoreboards: [],
    saves: { enabled: false, saveSchema: 1, manualSlots: false, maxBytes: 32_768 },
    files: Object.fromEntries(
      [...payload].map(([path, bytes]) => [path, { size: bytes.length, sha256: sha256(bytes) }]),
    ),
  };
  const manifest: OgmPakManifest =
    kind === 'ogm'
      ? { ...common, kind, entry: 'game.js', logical: { w: 320, h: 240 } }
      : { ...common, kind, rom: { system: 'gba', file: 'sample.gba', sram: 'srm' } };
  const stamp: HandheldGameStamp = {
    v: 1,
    gameId,
    buildId,
    slug,
    title,
    kind,
    installedAt,
    pakSha256: 'a'.repeat(64),
    pakSizeBytes: 2_048,
  };
  await put(dir, 'ogmpak.json', JSON.stringify(manifest));
  await put(player, 'shell/launch.sh', '#!/bin/sh\nOGM_ROOT=${OGM_ROOT:-/mnt/SDCARD/OGM}\n');
  await put(player, 'shell/config.json', JSON.stringify({ label: 'OGM', icon: 'icon.png', launch: 'launch.sh' }));
  await put(player, 'shell/icon.png', icon);
  await put(player, 'runtime/0.1.0/run.sh', '#!/bin/sh\n');
  await put(player, 'runtime/0.1.0/manifest.json', '{}');
  await put(player, 'runtime/0.1.0/bin/ogmrt', elf());
  return { root, player, pak: { dir, manifest, stamp } };
}

describe('handheld SD layouts', () => {
  it.each(HANDHELD_FIRMWARES)('builds a valid %s OGM layout, launcher and archive', async (fw) => {
    const { root, player, pak } = await fixture('ogm');
    const out = join(root, 'layout');
    const archive = join(root, 'layout.zip');
    const { files } = await buildLayout({ fw, playerDir: player, paks: [pak], out });
    const { launcherDir, iconPx } = FIRMWARE_LAYOUTS[fw];
    expect(files).toEqual(
      [
        `${launcherDir}/launch.sh`,
        ...(iconPx === null ? [] : [`${launcherDir}/config.json`, `${launcherDir}/icon.png`]),
        SD_MANIFEST,
        `OGM/games/dot-chase/${buildId}/credits.json`,
        `OGM/games/dot-chase/${buildId}/game.js`,
        `OGM/games/dot-chase/${buildId}/game.json`,
        `OGM/games/dot-chase/${buildId}/media/icon.png`,
        `OGM/games/dot-chase/${buildId}/ogmpak.json`,
        `OGM/games/dot-chase/${buildId}/portable.json`,
        'OGM/games/dot-chase/current',
        'OGM/runtime/0.1.0/bin/ogmrt',
        'OGM/runtime/0.1.0/manifest.json',
        'OGM/runtime/0.1.0/run.sh',
        'OGM/runtime/current',
      ].sort(),
    );
    expect(await readFile(join(out, 'OGM/games/dot-chase/current'), 'utf8')).toBe(`${buildId}\n`);
    expect(await validateLayout(out, fw)).toEqual([]);
    await zipLayout(out, archive);
    expect(await validateLayout(archive, fw)).toEqual([]);
    const second = join(root, 'repeated.zip');
    await zipLayout(out, second);
    expect(sha256(await readFile(archive))).toBe(sha256(await readFile(second)));
  });

  it.each(HANDHELD_FIRMWARES)('installs a synthetic GBA ROM and SRAM into %s native folders', async (fw) => {
    const { root, pak } = await fixture('rom');
    const out = join(root, 'layout');
    const { files } = await buildLayout({ fw, paks: [pak], out });
    const layout = FIRMWARE_LAYOUTS[fw];
    expect(files).toEqual(
      [
        SD_MANIFEST,
        `${layout.romDir}/Test- ROM-.gba`,
        `${layout.saveDir}/Test- ROM-.${layout.saveExtension}`,
        ...('boxArtDir' in layout ? [`${layout.boxArtDir}/Test- ROM-.png`] : []),
      ].sort(),
    );
    expect(await readFile(join(out, layout.saveDir, `Test- ROM-.${layout.saveExtension}`))).toEqual(
      Buffer.alloc(32_768, 5),
    );
    expect(await validateLayout(out, fw)).toEqual([]);
  });

  it('rebuilds inventory for a personal tree without changing the common layout', async () => {
    const { root, player, pak } = await fixture('ogm');
    const common = join(root, 'common');
    const out = join(root, 'personal');
    await buildLayout({ fw: 'spruce', playerDir: player, paks: [pak], out: common });
    const originalInventory = await readFile(join(common, SD_MANIFEST));
    await copyLayout(common, out, 'spruce', syntheticPair);
    expect(await readFile(join(common, SD_MANIFEST))).toEqual(originalInventory);
    await expect(stat(join(common, PAIR_FILE))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(join(out, PAIR_FILE))).toEqual(syntheticPair);
    expect(JSON.parse(await readFile(join(out, SD_MANIFEST), 'utf8')).files[PAIR_FILE]).toEqual({
      sha256: sha256(syntheticPair),
      size: syntheticPair.length,
    });
    const archive = join(root, 'personal.zip');
    await zipLayout(out, archive);
    expect(await validateLayout(archive, 'spruce')).toEqual([]);
    const zip = await ZipReader.open(archive);
    try {
      expect(zip.entries.find(({ name }) => name === PAIR_FILE)?.mode).toBe(0o100600);
    } finally {
      await zip.close();
    }
  });

  it('validates and extracts an uploaded Player ZIP through the real CLI', async () => {
    const { root, player } = await fixture('ogm');
    const archive = join(root, 'player.zip');
    const out = join(root, 'verified-player');
    await zipLayout(player, archive);
    const result = await gm([
      'export',
      'handheld',
      'validate-player',
      archive,
      '--version',
      '0.1.0',
      '--out',
      out,
      '--json',
    ]);
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(JSON.parse(result.out[0]!)).toMatchObject({ ok: true, playerVersion: '0.1.0', problems: [] });
    expect(await readFile(join(out, 'runtime/0.1.0/bin/ogmrt'))).toEqual(elf());

    const refused = join(root, 'mismatched-player');
    const wrongVersion = await gm([
      'export',
      'handheld',
      'validate-player',
      archive,
      '--version',
      '0.2.0',
      '--out',
      refused,
      '--json',
    ]);
    expect(wrongVersion.code).toBe(1);
    expect(JSON.parse(wrongVersion.out[0]!)).toMatchObject({ ok: false, problems: [{ code: 'version' }] });
    await expect(stat(refused)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('accepts the producer staged-tree package and verifies its runtime ledger', async () => {
    const { player } = await fixture('ogm');
    const originalRuntime = join(player, 'runtime/0.1.0');
    const files = {} as Record<string, { sha256: string; size: number }>;
    for (const path of ['run.sh', 'bin/ogmrt']) {
      const bytes = await readFile(join(originalRuntime, path));
      files[path] = { sha256: sha256(bytes), size: bytes.length };
    }
    await rm(join(originalRuntime, 'manifest.json'));
    await put(originalRuntime, 'runtime.json', JSON.stringify({ v: 1, version: '0.1.0', target: 'miyoo-mini', files }));
    await mkdir(join(player, 'App'));
    await rename(join(player, 'shell'), join(player, 'App/OGM'));
    await mkdir(join(player, 'OGM'));
    await rename(join(player, 'runtime'), join(player, 'OGM/runtime'));

    const result = await gm(['export', 'handheld', 'validate-player', player, '--version', '0.1.0', '--json']);
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(JSON.parse(result.out[0]!)).toMatchObject({ ok: true, playerVersion: '0.1.0' });

    await put(player, 'OGM/runtime/0.1.0/run.sh', '#!/bin/sh\nexit 1\n');
    const tampered = await gm(['export', 'handheld', 'validate-player', player, '--json']);
    expect(tampered.code).toBe(1);
    expect(JSON.parse(tampered.out[0]!)).toMatchObject({ ok: false, problems: [{ code: 'runtime-sha' }] });
  });

  it('exports a real Mini pak, then personalizes the validated cached layout', async () => {
    const { root, player } = await fixture('ogm');
    const pak = join(root, 'test.ogmpak');
    const { manifest, pakSha256, pakBytes } = await packPak(bundleFixture, pak);
    const stamp: HandheldGameStamp = {
      v: 1,
      gameId,
      buildId,
      slug: manifest.slug,
      title: manifest.title,
      kind: manifest.kind,
      installedAt,
      pakSha256,
      pakSizeBytes: pakBytes,
    };
    const stampPath = join(root, 'game.json');
    await writeFile(stampPath, JSON.stringify(stamp));
    const common = join(root, 'common');
    const shareable = join(root, 'shareable.zip');
    const exported = await gm([
      'export',
      'handheld',
      '--fw',
      'spruce',
      '--player',
      player,
      '--pak',
      pak,
      '--stamp',
      stampPath,
      '--out',
      common,
      '--zip',
      shareable,
      '--json',
    ]);
    expect(exported.code, JSON.stringify(exported)).toBe(0);
    const checked = await gm(['export', 'handheld', 'validate', '--fw', 'spruce', shareable, '--json']);
    expect(checked.code, JSON.stringify(checked)).toBe(0);
    expect(JSON.parse(checked.out[0]!)).toMatchObject({ ok: true, problems: [] });
    await expect(stat(join(common, PAIR_FILE))).rejects.toMatchObject({ code: 'ENOENT' });

    const pair = join(root, 'pair.json');
    const personal = join(root, 'personal.zip');
    const personalRoot = join(root, 'personal-files');
    await writeFile(pair, syntheticPair);
    const copied = await gm([
      'export',
      'handheld',
      '--from-layout',
      common,
      '--out',
      personalRoot,
      '--zip',
      personal,
      '--pair',
      pair,
      '--json',
    ]);
    expect(copied.code, JSON.stringify(copied)).toBe(0);
    expect((await stat(personal)).mode & 0o777).toBe(0o600);
    const reader = await ZipReader.open(personal);
    try {
      for (const path of [PAIR_FILE, SD_MANIFEST]) {
        const entry = reader.entries.find(({ name }) => name === path)!;
        const chunks: Buffer[] = [];
        for await (const chunk of await reader.stream(entry)) chunks.push(chunk as Buffer);
        expect(Buffer.concat(chunks)).toEqual(await readFile(join(personalRoot, path)));
      }
    } finally {
      await reader.close();
    }

    const zipOnly = join(root, 'zip-only.zip');
    const zipped = await gm(['export', 'handheld', '--from-layout', common, '--zip', zipOnly, '--json']);
    expect(zipped.code, JSON.stringify(zipped)).toBe(0);
    expect(await readFile(zipOnly)).toEqual(await readFile(shareable));

    await writeFile(pair, JSON.stringify({ claimToken: 'invalid-fixture-token' }));
    const invalidOut = join(root, 'invalid-pairing');
    const invalid = await gm([
      'export',
      'handheld',
      '--from-layout',
      common,
      '--pair',
      pair,
      '--out',
      invalidOut,
      '--json',
    ]);
    expect(invalid.code).toBe(1);
    expect(JSON.parse(invalid.out[0]!)).toMatchObject({ ok: false, problems: [{ code: 'pair' }] });
    expect(invalid.out.join('\n')).not.toContain('invalid-fixture-token');
    await expect(stat(invalidOut)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each([
    ['export', ['export', 'handheld', '--pak', 'input.ogmpak']],
    ['player', ['export', 'handheld', 'validate-player', 'player.zip']],
  ])('returns a JSON %s error when the output parent is a file', async (code, command) => {
    const root = tempDir('handheld-output-');
    await put(root, 'file', 'existing');
    const result = await gm([...command, '--out', join(root, 'file', 'output'), '--json']);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out[0]!)).toMatchObject({ ok: false, problems: [{ code }] });
  });

  it('dispatches a genuine ROM pak directly to the firmware paths without a Player', async () => {
    const root = tempDir('handheld-rom-pak-');
    const bundle = join(root, 'bundle');
    await cp(bundleFixture, bundle, { recursive: true });
    const metadataPath = join(bundle, 'portable.json');
    const metadata = JSON.parse(await readFile(metadataPath, 'utf8')) as Record<string, unknown>;
    await rm(join(bundle, 'game'), { recursive: true });
    await writeFile(
      metadataPath,
      JSON.stringify({
        ...metadata,
        entry: 'game/sample.gba',
        title: 'Sample ROM',
        kind: 'rom',
        rom: { system: 'gba', file: 'sample.gba', sram: 'srm' },
      }),
    );
    await put(bundle, 'game/sample.gba', Buffer.alloc(1_024, 2));
    await put(bundle, 'game/sample.srm', Buffer.alloc(32_768, 4));
    const pak = join(root, 'rom.ogmpak');
    await packPak(bundle, pak);
    const out = join(root, 'sd');
    const result = await gm(['export', 'handheld', '--fw', 'minui', '--pak', pak, '--out', out, '--json']);
    expect(result.code, JSON.stringify(result)).toBe(0);
    expect(JSON.parse(result.out[0]!).files).toEqual([
      SD_MANIFEST,
      'Roms/Game Boy Advance (GBA)/Sample ROM.gba',
      'Saves/GBA/Sample ROM.sav',
    ]);
  });

  it.skipIf(Boolean(armSmokeUnavailable))(
    `plays the validated SD tree for 300 ARM ticks${armSmokeUnavailable ? ` (${armSmokeUnavailable})` : ''}`,
    async () => {
      const { root, player } = await fixture('ogm');
      const pak = join(root, 'test.ogmpak');
      const { manifest, pakSha256, pakBytes } = await packPak(bundleFixture, pak);
      const stamp: HandheldGameStamp = {
        v: 1,
        gameId,
        buildId,
        slug: manifest.slug,
        title: manifest.title,
        kind: manifest.kind,
        installedAt,
        pakSha256,
        pakSizeBytes: pakBytes,
      };
      const stampPath = join(root, 'game.json');
      await writeFile(stampPath, JSON.stringify(stamp));
      await copyFile(armBinary!, join(player, 'runtime/0.1.0/bin/ogmrt'));
      await put(
        player,
        'shell/launch.sh',
        '#!/bin/sh\nOGM_ROOT=${OGM_ROOT:-/mnt/SDCARD/OGM}\nexec "$OGM_ROOT/runtime/0.1.0/bin/ogmrt" "$@"\n',
      );
      const out = join(root, 'sd');
      const result = await gm([
        'export',
        'handheld',
        '--fw',
        'spruce',
        '--player',
        player,
        '--pak',
        pak,
        '--stamp',
        stampPath,
        '--out',
        out,
        '--json',
      ]);
      expect(result.code, JSON.stringify(result)).toBe(0);
      const output = execFileSync(
        'docker',
        [
          'run',
          '--rm',
          '--pull',
          'never',
          '--network',
          'none',
          '--platform',
          'linux/arm/v7',
          '-m',
          '128m',
          '-v',
          `${out}:/mnt/SDCARD:ro`,
          armImage!,
          'sh',
          '/mnt/SDCARD/App/OGM/launch.sh',
          '--game',
          `/mnt/SDCARD/OGM/games/${manifest.slug}/${buildId}`,
          '--ticks',
          '300',
          '--state-json',
        ],
        { encoding: 'utf8', timeout: 90_000 },
      );
      const state = output.split('\n').find((line) => line.startsWith('state '));
      expect(JSON.parse(state?.slice(6) ?? '{}')).toMatchObject({
        tick: 300,
        fingerprint: '9c150033e66b1757b7d76e933e25ab37cab121fecbff80572e2d8492d1d89d57',
      });
    },
    120_000,
  );

  it.each([
    ['crlf', (out: string) => put(out, 'App/OGM/launch.sh', '#!/bin/sh\r\nOGM_ROOT=/mnt/SDCARD/OGM\r\n')],
    ['exec-bit', (out: string) => chmod(join(out, 'App/OGM/launch.sh'), 0o644)],
    ['elf', (out: string) => put(out, 'OGM/runtime/0.1.0/bin/ogmrt', elf(0x3e))],
    ['config', (out: string) => put(out, 'App/OGM/config.json', '{"label":"OGM","launch":"missing.sh"}')],
    ['config', (out: string) => put(out, 'App/OGM/config.json', '{"label":"OGM","launch":"icon.png"}')],
    ['budget', (out: string) => truncate(join(out, 'OGM/games/dot-chase', buildId, 'game.js'), 30 * 1024 * 1024 + 1)],
    ['fat-name', (out: string) => put(out, 'Roms/GBA/Bad:Name.gba', 'blocked')],
    ['current', (out: string) => put(out, 'OGM/games/dot-chase/current', 'absent\n')],
    ['pak-sha', (out: string) => put(out, `OGM/games/dot-chase/${buildId}/game.js`, 'void 1;')],
    ['manifest', (out: string) => put(out, 'unrecorded.txt', 'unexpected')],
  ] as const)('reports %s when an otherwise valid tree is changed', async (code, modify) => {
    const { root, player, pak } = await fixture('ogm');
    const out = join(root, 'layout');
    await buildLayout({ fw: 'spruce', playerDir: player, paks: [pak], out });
    await modify(out);
    expect(await validateLayout(out, 'spruce')).toEqual(expect.arrayContaining([expect.objectContaining({ code })]));
  });

  it('rejects a layout containing only the SD inventory', async () => {
    const root = tempDir('handheld-empty-');
    await finishLayout(root, 'spruce');
    expect(await validateLayout(root, 'spruce')).toMatchObject([{ code: 'content' }]);
  });

  it('rejects ZIP checksum damage even when the SD inventory still matches', async () => {
    const { root, pak } = await fixture('rom');
    const out = join(root, 'layout');
    const archive = join(root, 'layout.zip');
    await buildLayout({ fw: 'minui', paks: [pak], out });
    await zipLayout(out, archive);
    const bytes = await readFile(archive);
    const central = bytes.readUInt32LE(bytes.length - 6);
    const checksum = bytes.readUInt32LE(14) ^ 1;
    bytes.writeUInt32LE(checksum >>> 0, 14);
    bytes.writeUInt32LE(checksum >>> 0, central + 16);
    await writeFile(archive, bytes);

    const problems = await validateLayout(archive, 'minui');
    expect(problems).toEqual([expect.objectContaining({ detail: expect.stringContaining('checksum differs') })]);
  });

  it('rejects FAT directory case collisions in a tree and its ZIP', async () => {
    const { root, pak } = await fixture('rom');
    const out = join(root, 'layout');
    const archive = join(root, 'layout.zip');
    await buildLayout({ fw: 'spruce', paks: [pak], out });
    await put(out, 'OGM/data/score.txt', 'score');
    await put(out, 'OGM/Data/index.txt', 'index');
    await rm(join(out, SD_MANIFEST));
    await finishLayout(out, 'spruce');
    await zipLayout(out, archive);

    for (const source of [out, archive]) {
      expect(await validateLayout(source, 'spruce')).toMatchObject([{ code: 'fat-name' }]);
    }
  });

  it('accepts the exact Mini payload ceiling with both required metadata files', async () => {
    const { root, player, pak } = await fixture('ogm');
    const entry = pak.manifest.files['game.js']!;
    const payload = Buffer.alloc(entry.size + MINI_PAK_HARD_MAX_BYTES - pak.manifest.sizeBytes);
    entry.size = payload.length;
    entry.sha256 = sha256(payload);
    pak.manifest.sizeBytes = MINI_PAK_HARD_MAX_BYTES;
    await put(pak.dir, 'game.js', payload);
    await put(pak.dir, 'ogmpak.json', JSON.stringify(pak.manifest));

    const out = join(root, 'layout');
    await buildLayout({ fw: 'spruce', playerDir: player, paks: [pak], out });
    expect(await validateLayout(out, 'spruce')).toEqual([]);
  });
});
