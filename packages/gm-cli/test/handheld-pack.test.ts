import { createHash } from 'node:crypto';
import { cpSync, existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { budgetVerdict, packPak, readPak, unpackPak } from '../src/handheld/pack.js';
import { stageMiniForPublish } from '../src/handheld/publish-step.js';
import { smokePak } from '../src/handheld/smoke.js';
import { readTar, writeTar } from '../src/handheld/tar.js';

const fixture = fileURLToPath(new URL('./fixtures/handheld/bundle-mini/', import.meta.url));
// eslint-disable-next-line no-restricted-properties -- This optional test fixture is outside runtime configuration.
const ogmrt = process.env.OGMRT_BIN;
const sdk = '0.0.0-core.531e049a4b80';
let scratch: string;
let bundle: string;

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'mini-packer-test-'));
  bundle = join(scratch, 'bundle');
  await cp(fixture, bundle, { recursive: true });
});

afterEach(async () => {
  await rm(scratch, { force: true, recursive: true });
});

async function editMetadata(overrides: Record<string, unknown>) {
  const file = join(bundle, 'portable.json');
  const data: unknown = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...(data as Record<string, unknown>), ...overrides }));
}

describe('Mini pak', () => {
  it('is deterministic after metadata identity, mtime and directory order change', async () => {
    const first = join(scratch, 'a.ogmpak');
    const second = join(scratch, 'b.ogmpak');
    const a = await packPak(bundle, first);
    const gameSource = join(bundle, 'game/game.js');
    const source = await readFile(gameSource);
    await rm(gameSource);
    await writeFile(gameSource, source);
    await utimes(gameSource, 1234, 5678);
    await editMetadata({ buildId: 'new-build', id: 'g_other' });
    const b = await packPak(bundle, second);
    expect(a.pakSha256).toBe(b.pakSha256);
    expect(await readFile(first)).toEqual(await readFile(second));
    expect(a.manifest.files['game.js']?.sha256).toBe(createHash('sha256').update(source).digest('hex'));
    const tar = readTar(first, 32 * 1024 * 1024);
    expect((await tar.next()).value?.path).toBe('ogmpak.json');
    await tar.return(undefined);
    const { manifest, entries, pakSha256, pakBytes } = await readPak(first);
    expect(manifest).toEqual(a.manifest);
    expect(pakSha256).toBe(a.pakSha256);
    expect(pakBytes).toBe(a.pakBytes);
    for await (const { path, bytes } of entries) {
      if (path === 'portable.json') {
        const portable = JSON.parse(bytes.toString('utf8'));
        expect(portable).not.toHaveProperty('buildId');
        expect(portable).not.toHaveProperty('id');
        expect(portable.entry).toBe('game.js');
      }
    }
  });

  it('unpacks the checked manifest to an empty directory and protects existing files', async () => {
    const pak = join(scratch, 'test.ogmpak');
    const { manifest, pakSha256, pakBytes } = await packPak(bundle, pak);
    const out = join(scratch, 'existing');
    await mkdir(out);
    expect(await unpackPak(pak, out)).toEqual({ manifest, pakSha256, pakBytes });
    expect(JSON.parse(await readFile(join(out, 'ogmpak.json'), 'utf8'))).toEqual(manifest);
    expect(await readFile(join(out, 'game.js'))).toEqual(await readFile(join(bundle, 'game/game.js')));
    await expect(unpackPak(pak, out)).rejects.toThrow('empty directory');
    await expect(packPak(bundle, pak)).rejects.toThrow('EEXIST');
    expect((await readPak(pak)).manifest).toEqual(manifest);
  });

  it('rejects a member whose bytes differ from the pak ledger', async () => {
    const pak = join(scratch, 'test.ogmpak');
    await packPak(bundle, pak);
    const bytes = await readFile(pak);
    const marker = bytes.indexOf(Buffer.from('globalThis.state'));
    expect(marker).toBeGreaterThan(0);
    bytes[marker] = 0x47;
    await writeFile(pak, bytes);
    const failedDestination = join(scratch, 'failed');
    await expect(unpackPak(pak, failedDestination)).rejects.toThrow('SHA-256');
    expect(existsSync(failedDestination)).toBe(false);
  });

  it.each(['portable.json', 'Game.js', 'é.png'])('rejects ambiguous or unusable bundled path %s', async (name) => {
    await writeFile(join(bundle, 'game', name), 'fixture');
    await expect(packPak(bundle, join(scratch, 'bad.ogmpak'))).rejects.toThrow(/collision|invalid pak path/i);
  });

  it('rejects a symlink in the portable bundle', async () => {
    await symlink(join(bundle, 'credits.json'), join(bundle, 'game', 'extra.json'));
    await expect(packPak(bundle, join(scratch, 'bad.ogmpak'))).rejects.toThrow('regular file');
  });

  it('reserves the outer media directory before hoisting game members', async () => {
    await mkdir(join(bundle, 'game', 'media'));
    await writeFile(join(bundle, 'game', 'media', 'asset.png'), 'fixture');
    await expect(packPak(bundle, join(scratch, 'bad.ogmpak'))).rejects.toThrow('game/media');
  });

  it('retains an asset whose path needs a POSIX ustar directory prefix', async () => {
    const prefix = `assets/${'p'.repeat(80)}`;
    const name = `${'n'.repeat(24)}.bin`;
    await mkdir(join(bundle, 'game', prefix), { recursive: true });
    await writeFile(join(bundle, 'game', prefix, name), 'fixture');
    const pak = join(scratch, 'test.ogmpak');
    await packPak(bundle, pak);
    const { entries } = await readPak(pak);
    const files = new Map<string, Buffer>();
    for await (const { path, bytes } of entries) files.set(path, bytes);
    expect(files.get(`${prefix}/${name}`)?.toString()).toBe('fixture');
  });

  it('honors the S7 warning band and lists large files on a custom budget failure', async () => {
    expect(budgetVerdict(24 * 1024 ** 2 + 1).level).toBe('warn');
    expect(budgetVerdict(30 * 1024 ** 2 + 1).level).toBe('fail');
    await editMetadata({ budgets: { mini: { bundle: 1024 } } });
    await writeFile(join(bundle, 'game', 'large.bin'), Buffer.alloc(2048));
    await expect(packPak(bundle, join(scratch, 'bad.ogmpak'))).rejects.toThrow(
      /Largest files: large\.bin \(2048 bytes\)/,
    );
  });

  it('fails a file beyond the hard Mini limit before writing an archive', async () => {
    const largest = join(bundle, 'game', 'large.bin');
    await writeFile(largest, 'fixture');
    await truncate(largest, 30 * 1024 ** 2 + 1);
    const pak = join(scratch, 'bad.ogmpak');
    await expect(packPak(bundle, pak)).rejects.toThrow(/Largest files: large\.bin \(31457281 bytes\)/);
    expect(existsSync(pak)).toBe(false);
  });

  it('rejects a manifest larger than the handheld loader can read', async () => {
    const assets = join(bundle, 'game', `assets-${'a'.repeat(130)}`);
    await mkdir(assets);
    for (let index = 0; index < 3_600; index++) {
      await writeFile(join(assets, `${'b'.repeat(85)}-${index}.bin`), '');
    }

    const pak = join(scratch, 'bad.ogmpak');
    await expect(packPak(bundle, pak).then(() => undefined)).rejects.toThrow('Mini pak manifest exceeds 1048576 bytes');
    expect(existsSync(pak)).toBe(false);

    await writeTar(pak, [{ path: 'ogmpak.json', bytes: Buffer.alloc(1024 * 1024 + 1) }]);
    await expect(readPak(pak)).rejects.toThrow('Mini pak manifest exceeds 1048576 bytes');
  });

  it('preserves ROM and raw SRAM bytes with no ogmrt invocation', async () => {
    await rm(join(bundle, 'game/game.js'));
    await editMetadata({
      kind: 'rom',
      entry: 'game/Sample.gba',
      rom: { system: 'gba', file: 'Sample.gba', sram: 'srm' },
    });
    await writeFile(join(bundle, 'game/Sample.gba'), 'original ROM test bytes');
    await writeFile(join(bundle, 'game/Sample.srm'), Buffer.alloc(32768, 0xa5));
    const pak = join(scratch, 'test.ogmpak');
    const { manifest } = await packPak(bundle, pak);
    expect(manifest).toMatchObject({ kind: 'rom', rom: { file: 'Sample.gba' } });
    expect(manifest.files['Sample.srm']?.size).toBe(32768);
    expect(await smokePak(pak, '/missing/ogmrt')).toEqual({ kind: 'rom' });
  });

  it.skipIf(!ogmrt)('reports 300 completed ticks from the real runtime', async () => {
    const pak = join(scratch, 'test.ogmpak');
    await packPak(bundle, pak);
    expect(await smokePak(pak, ogmrt!)).toEqual({
      kind: 'ogm',
      ticks: 300,
      state: { tick: 300, state: { tick: 300 }, fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/u) },
    });
  });

  it.skipIf(!ogmrt)('does not count an early successful exit as a 300-tick proof', async () => {
    await writeFile(join(bundle, 'game/game.js'), 'globalThis.state = {}; globalThis.tick = () => ogm.exit(0);');
    const pak = join(scratch, 'test.ogmpak');
    await packPak(bundle, pak);
    await expect(smokePak(pak, ogmrt!)).rejects.toThrow('300 ticks');
  });

  it.skipIf(!ogmrt)('reports a native game breaching its Mini heap cap', async () => {
    await writeFile(
      join(bundle, 'game/game.js'),
      'globalThis.state = {}; globalThis.tick = () => { globalThis.state.bytes = new ArrayBuffer(64 * 1024 * 1024); };',
    );
    const pak = join(scratch, 'test.ogmpak');
    await packPak(bundle, pak);
    await expect(smokePak(pak, ogmrt!)).rejects.toThrow(/OGM_MEM_KB=49152:[\s\S]*out of memory/i);
  });
});

describe('publish Mini artifact', () => {
  async function prepare(targets: string[], runtime: string) {
    const snapshot = join(scratch, 'snapshot');
    await mkdir(snapshot);
    await writeFile(join(snapshot, 'manifest.json'), JSON.stringify({ sdk, portable: { targets } }));
    const checks: string[] = [];
    return {
      snapshot,
      checks,
      options: {
        snapshot,
        scratch,
        checkout: scratch,
        slug: 'portable-pak-fixture',
        ogmrt: runtime,
        exportBundle: (out: string) => cpSync(bundle, out, { recursive: true }),
        passCheck: (name: string) => checks.push(`${name}: passed`),
        failCheck: async (name: string) => {
          checks.push(`${name}: failed`);
        },
        warn: () => undefined,
      },
    };
  }

  it('keeps the existing snapshot for a game without a Mini target', async () => {
    const { snapshot, checks, options } = await prepare(['web'], '/missing/ogmrt');
    await stageMiniForPublish(options);
    expect(await readdir(snapshot)).toEqual(['manifest.json']);
    expect(checks).toEqual([]);
  });

  it('fails closed before publishing a pak if the runtime is unavailable', async () => {
    const { snapshot, checks, options } = await prepare(['mini'], '/missing/ogmrt');
    await expect(stageMiniForPublish(options)).rejects.toThrow('OGMRT_BIN');
    expect(await readdir(snapshot)).toEqual(['manifest.json']);
    expect(checks).toEqual(['handheld export: passed', 'handheld pak: passed', 'handheld smoke: failed']);
  });

  it.skipIf(!ogmrt)('writes the pack and its exact sidecar only after the native smoke', async () => {
    await editMetadata({ slug: 'older-source-name', sdk: '^1.0.0' });
    const { snapshot, checks, options } = await prepare(['mini'], ogmrt!);
    await stageMiniForPublish(options);
    const pak = join(snapshot, 'handheld/portable-pak-fixture-mini.ogmpak');
    const bytes = await readFile(pak);
    const sidecar = JSON.parse(await readFile(`${pak}.json`, 'utf8'));
    expect(sidecar).toEqual({
      ...(await readPak(pak)).manifest,
      pakSha256: createHash('sha256').update(bytes).digest('hex'),
      pakBytes: bytes.length,
    });
    expect(sidecar).toMatchObject({ slug: 'portable-pak-fixture', sdk });
    expect(checks).toEqual(['handheld export: passed', 'handheld pak: passed', 'handheld smoke: passed']);
    expect(await readdir(scratch)).toEqual(['bundle', 'snapshot']);
  });
});
