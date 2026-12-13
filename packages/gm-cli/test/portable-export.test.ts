import { createHash } from 'node:crypto';
import { access, copyFile, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as assetCards from '@ogm/asset-cards';
import { artifactExportRightsSchema, portableBundleSchema } from '@ogm/contracts';
import { cachePlanSchema } from '@ogm/contracts/assets';
import { describe, expect, it, vi } from 'vitest';

import { readPak } from '../src/handheld/pack.js';
import { stageMiniForPublish } from '../src/handheld/publish-step.js';
import * as smoke from '../src/handheld/smoke.js';
import { readPortableAssets } from '../src/portable-export/assets.js';
import { gm, tempDir } from './helpers.js';
import { markerId, markerPack, portableFixture } from './portable-export-fixture.js';

describe('gm export --profile', () => {
  it('builds the currently locked Mini asset despite a valid older cache plan for the same id', async () => {
    const fixture = await portableFixture();
    const out = join(fixture.cwd, 'bundle');
    const result = await gm(['export', '--profile', 'mini', '--out', out, '--json'], { cwd: fixture.cwd });
    expect(result.out.join('\n')).toBeTruthy();
    expect(result.code, result.out.join('\n')).toBe(0);
    expect(JSON.parse(result.out[0]!)).toMatchObject({ ok: true, outputDir: out });
    const manifest = portableBundleSchema.parse(JSON.parse(await readFile(join(out, 'portable.json'), 'utf8')));
    expect(manifest).toMatchObject({ entry: 'game/game.js', profile: 'mini', slug: 'portable-signals', kind: 'ogm' });
    const files = await readdir(join(out, 'game/files'));
    expect(files).toHaveLength(1);
    const file = files[0]!;
    const bytes = await readFile(join(out, 'game/files', file));
    expect(file.split('.')[0]).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(file).not.toBe(fixture.miniName);
    expect(file).not.toBe(fixture.desktopName);
    expect(await readFile(join(fixture.cwd, 'public/a', fixture.miniName))).toEqual(fixture.staleMini);
    const script = await readFile(join(out, 'game/game.js'), 'utf8');
    expect(script).toContain(`./files/${file}`);
    expect(script).not.toContain('/a/');
    const assets = await readFile(join(out, 'game/assets/manifest.json'), 'utf8');
    expect(assets).toContain(`../files/${file}`);
    expect(assets).not.toContain(fixture.desktopName);
    expect(assets).not.toContain('/a/');
  });

  it('refuses the private asset by id and pack without creating output', async () => {
    const { cwd } = await portableFixture({ privateAsset: true });
    const out = join(cwd, 'bundle');
    const result = await gm(['export', '--profile', 'mini', '--out', out, '--json'], { cwd });
    expect(result.code).toBe(1);
    expect(result.out.join('\n')).toContain(markerId);
    expect(result.out.join('\n')).toContain(markerPack);
    await expect(access(out)).rejects.toThrow();
  });

  it('stages a personal-only Mini bundle for publish and checks the released artifact by distribution mode', async () => {
    const fixture = await portableFixture({ privateAsset: true });
    const snapshot = tempDir('gm-portable-release-');
    const sdk = '0.0.0-core.531e049a4b80';
    await writeFile(join(snapshot, 'manifest.json'), JSON.stringify({ ...fixture.manifest, sdk }));
    await copyFile(join(fixture.cwd, 'assets.lock.json'), join(snapshot, 'assets.lock.json'));
    const licenseFor = assetCards.licenseFor;
    const fixtureLicense = {
      ...licenseFor('CC0-1.0')!,
      personal_devices: { by: 'kevin' as const, on: '2026-12-12', quote: 'Personal device copies are permitted.' },
    };
    const licence = vi.spyOn(assetCards, 'licenseFor').mockImplementation((id) => {
      return id === fixtureLicense.id ? fixtureLicense : licenseFor(id);
    });
    const smokePak = vi.spyOn(smoke, 'smokePak').mockResolvedValue({ kind: 'ogm', ticks: 300, state: {} });
    try {
      await stageMiniForPublish({
        snapshot,
        scratch: fixture.cwd,
        checkout: fixture.cwd,
        slug: fixture.manifest.id,
        ogmrt: '/unused',
        async exportBundle(out, args) {
          const result = await gm([...args, '--json'], { cwd: fixture.cwd });
          expect(result.code, [...result.out, ...result.err].join('\n')).toBe(0);
          expect(JSON.parse(result.out[0]!)).toMatchObject({ ok: true, outputDir: out });
        },
        passCheck: () => undefined,
        failCheck: async () => undefined,
        warn: () => undefined,
      });
      const pak = join(snapshot, 'handheld', `${fixture.manifest.id}-mini.ogmpak`);
      expect((await readPak(pak)).manifest).toMatchObject({ kind: 'ogm', sdk, slug: fixture.manifest.id });
      expect(smokePak).toHaveBeenCalledOnce();
      const check = (mode: string) =>
        gm(['check', 'assets', '--artifact', '--export', mode, '--json'], { cwd: snapshot });
      const personal = await check('personal');
      expect(personal.code).toBe(0);
      expect(artifactExportRightsSchema.parse(JSON.parse(personal.out[0]!)).blockers).toEqual([]);
      const shareable = await check('shareable');
      expect(shareable.code).toBe(1);
      expect(artifactExportRightsSchema.parse(JSON.parse(shareable.out[0]!)).blockers).toEqual([
        expect.objectContaining({ assetId: markerId, pack: markerPack }),
      ]);
    } finally {
      smokePak.mockRestore();
      licence.mockRestore();
    }
  });

  it('refuses a symbolic link in place of the snapshotted lock', async () => {
    const { cwd } = await portableFixture({ rom: true });
    const out = join(cwd, 'bundle');
    await rename(join(cwd, 'assets.lock.json'), join(cwd, 'other-lock.json'));
    await symlink('other-lock.json', join(cwd, 'assets.lock.json'));
    const result = await gm(['export', '--profile', 'mini', '--out', out, '--json'], { cwd });
    expect(result.code).toBe(1);
    expect(result.out.join('\n')).toContain('path contains a symbolic link: assets.lock.json');
    await expect(access(out)).rejects.toThrow();
  });

  it('refuses a source reference to a stale asset URL before promoting the bundle', async () => {
    const { cwd, miniName } = await portableFixture();
    const out = join(cwd, 'bundle');
    await writeFile(join(cwd, 'src/main.mini.js'), `globalThis.tick = () => '/a/${miniName}';`);
    const result = await gm(['export', '--profile', 'mini', '--out', out, '--json'], { cwd });
    expect(result.code).toBe(1);
    expect(result.out.join('\n')).toContain(`asset outside the selected portable tier: /a/${miniName}`);
    await expect(access(out)).rejects.toThrow();
  });

  it('rejects a manifest asset whose cache-plan file belongs to a different locked id', async () => {
    const { cwd, miniName } = await portableFixture();
    const planPath = join(cwd, 'public/assets/cache-plan.json');
    const plan = cachePlanSchema.parse(JSON.parse(await readFile(planPath, 'utf8')));
    const otherId = 't3:portable-signals/image/other';
    plan.entries.find((entry) => entry.url === `/a/${miniName}`)!.ids = [otherId];
    await writeFile(planPath, JSON.stringify(plan));
    await expect(readPortableAssets(cwd, 'mini', new Set([markerId, otherId]))).rejects.toThrow(
      `Portable asset ${markerId} does not own this file`,
    );
  });

  it('builds missing Mini assets in a private copy and leaves the source tree intact', async () => {
    const { cwd } = await portableFixture();
    await rm(join(cwd, 'public/a'), { recursive: true });
    await rm(join(cwd, 'public/assets'), { recursive: true });
    await writeFile(
      join(cwd, 'src/main.mini.js'),
      `import assets from '../public/assets/manifest.json';
globalThis.tick = () => Object.keys(assets.files).length;`,
    );
    const out = join(cwd, 'bundle');
    const result = await gm(['export', '--profile', 'mini', '--out', out, '--json'], { cwd });
    expect(result.code, result.out.join('\n')).toBe(0);
    const files = await readdir(join(out, 'game/files'));
    expect(files).toHaveLength(1);
    expect(await readFile(join(out, 'game/game.js'), 'utf8')).toContain(`./files/${files[0]}`);
    await expect(access(join(cwd, 'public/assets'))).rejects.toThrow();
    await expect(access(join(cwd, 'public/a'))).rejects.toThrow();
  });

  it('preserves an existing output directory', async () => {
    const { cwd } = await portableFixture({ rom: true });
    const out = join(cwd, 'bundle');
    await mkdir(out);
    await writeFile(join(out, 'existing.txt'), 'keep this file');
    const result = await gm(['export', '--profile', 'mini', '--out', out, '--json'], { cwd });
    expect(result.code).toBe(1);
    expect(await readdir(out)).toEqual(['existing.txt']);
    expect(await readFile(join(out, 'existing.txt'), 'utf8')).toBe('keep this file');
  });

  it('keeps native GBA cart and SRAM bytes together', async () => {
    const fixture = await portableFixture({ rom: true });
    const out = join(fixture.cwd, 'bundle');
    const result = await gm(['export', '--profile', 'mini', '--out', out, '--json'], { cwd: fixture.cwd });
    expect(result.code, result.out.join('\n')).toBe(0);
    const manifest = portableBundleSchema.parse(JSON.parse(await readFile(join(out, 'portable.json'), 'utf8')));
    expect(manifest).toMatchObject({
      kind: 'rom',
      entry: 'game/fixture-cart.gba',
      rom: { file: 'fixture-cart.gba', sram: 'srm' },
      requires: [],
      render: { api: 'canvas2d-subset', logical: { w: 240, h: 160 }, fit: 'integer' },
    });
    expect((await readFile(join(out, 'game/fixture-cart.gba'))).equals(fixture.cart)).toBe(true);
    expect(await readFile(join(out, 'game/fixture-cart.srm'))).toEqual(fixture.save);
  });
});
