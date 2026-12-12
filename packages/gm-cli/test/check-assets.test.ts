import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { artifactExportRightsSchema, type AssetCard, type AssetsLock } from '@ogm/contracts';

import { gm, tempDir } from './helpers.js';
import { ORC, SYNTY, WALL, preparedLibrary, useOrc } from './assets-fixture.js';

const ORC_FILE = 'packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format/character-orc.glb';

function writeBlobLock(
  cwd: string,
  bytes: string,
  game: { audience?: 'private' | 'public'; redistribution?: 'none' } = {},
): void {
  writeFileSync(
    join(cwd, 'assets.lock.json'),
    `${JSON.stringify({
      version: 1,
      family: 'chunky-low-poly',
      pov: 'iso',
      ...(game.audience ? { audience: game.audience } : {}),
      assets: [
        {
          id: 't3:coin-hop/model/door',
          sha256: createHash('sha256').update(bytes).digest('hex'),
          path: 'model/door.glb',
          source: 'blob',
          license: 'LicenseRef-made-by-agent',
          rights: {
            uses: ['in-game'],
            audience: game.redistribution ? 'private' : 'public',
            redistribution: game.redistribution ?? 'free',
            attribution: null,
          },
          credit: {
            pack: 'coin-hop',
            title: 'Made for this game',
            licenseSource: 'created for this game',
            attribution: 'none required',
            source: { label: 'agent-generated' },
          },
          added: '2026-11-02',
        },
      ],
    })}\n`,
  );
}

describe('gm check assets', () => {
  it('accepts a lock resolvable from the library and reports a changed or missing library file by id', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    await useOrc(cwd, root);
    expect(await gm(['check', 'assets'], { cwd, env: { OGM_ASSETS_ROOT: root } })).toEqual({
      code: 0,
      out: [],
      err: [],
    });
    writeFileSync(join(root, ORC_FILE), 'changed');
    const changed = await gm(['check', 'assets'], { cwd, env: { OGM_ASSETS_ROOT: root } });
    expect(changed.code).toBe(1);
    expect(changed.err.join('\n')).toContain(`${ORC}  sha-mismatch`);
    rmSync(join(root, ORC_FILE));
    const missing = await gm(['check', 'assets'], { cwd, env: { OGM_ASSETS_ROOT: root } });
    expect(missing.code).toBe(1);
    expect(missing.err.join('\n')).toContain(
      `${ORC}  missing-file  Models/GLB format/character-orc.glb is missing from the library source. Try: gm packs import`,
    );
  });

  it('verifies vendored files and their companions in the repo', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    await gm(['assets', 'use', WALL, '--vendor', '--family', 'chunky-low-poly', '--pov', 'iso'], {
      cwd,
      env: { OGM_ASSETS_ROOT: root },
    });
    expect((await gm(['check', 'assets'], { cwd, env: { OGM_ASSETS_ROOT: root } })).code).toBe(0);
    writeFileSync(join(cwd, 'assets/model/kenney-mini-dungeon/colormap.png'), 'changed');
    const changed = await gm(['check', 'assets'], { cwd, env: { OGM_ASSETS_ROOT: root } });
    expect(changed.code).toBe(1);
    expect(changed.err.join('\n')).toContain(
      `${WALL}  sha-mismatch  assets/model/kenney-mini-dungeon/colormap.png sha256 does not match the lock`,
    );
  });

  it('resolves a tier-3 entry from the blob store by sha', async () => {
    const cwd = tempDir();
    const blobs = tempDir('gm-blobs-');
    writeBlobLock(cwd, 'door-bytes');
    const hex = createHash('sha256').update('door-bytes').digest('hex');
    mkdirSync(join(blobs, 'blobs/sha256'), { recursive: true });
    writeFileSync(join(blobs, 'blobs/sha256', hex), 'door-bytes');
    expect((await gm(['check', 'assets'], { cwd, env: { OGM_BLOB_ROOT: blobs } })).code).toBe(0);
    rmSync(join(blobs, 'blobs/sha256', hex));
    const missing = await gm(['check', 'assets'], { cwd, env: { OGM_BLOB_ROOT: blobs } });
    expect(missing.code).toBe(1);
    expect(missing.err.join('\n')).toContain('t3:coin-hop/model/door  missing-file');
  });

  /* #2141: Blobs is a private family game; Kevin approved a sprite whose pack forbids redistribution. */
  it('passes an asset whose pack forbids redistribution only in a private game, naming it otherwise', async () => {
    const blobs = tempDir('gm-blobs-');
    const hex = createHash('sha256').update('door-bytes').digest('hex');
    mkdirSync(join(blobs, 'blobs/sha256'), { recursive: true });
    writeFileSync(join(blobs, 'blobs/sha256', hex), 'door-bytes');
    const family = tempDir();
    writeBlobLock(family, 'door-bytes', { audience: 'private', redistribution: 'none' });
    expect(await gm(['check', 'assets'], { cwd: family, env: { OGM_BLOB_ROOT: blobs } })).toMatchObject({ code: 0 });

    const open = tempDir();
    writeBlobLock(open, 'door-bytes', { audience: 'public', redistribution: 'none' });
    const refused = await gm(['check', 'assets'], { cwd: open, env: { OGM_BLOB_ROOT: blobs } });
    expect(refused.code).toBe(1);
    expect(refused.err.join('\n')).toContain(
      "t3:coin-hop/model/door: redistribution none cannot enter a public game's lock",
    );
    const publicRepo = await gm(['check', 'assets', '--repo-visibility', 'public'], {
      cwd: family,
      env: { OGM_BLOB_ROOT: blobs },
    });
    expect(publicRepo.code).toBe(1);
    expect(publicRepo.err.join('\n')).toContain('t3:coin-hop/model/door  no-redistribution');
  });

  it('detects stale lock rights from the current index', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    await useOrc(cwd, root);
    const path = join(cwd, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(path, 'utf8')) as AssetsLock;
    lock.assets[0]!.rights.audience = 'private';
    writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`);
    const result = await gm(['check', 'assets'], { cwd, env: { OGM_ASSETS_ROOT: root } });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain(`${ORC}  stale-rights`);
  });

  it('fails a legacy lock entry that has no credit metadata', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    await useOrc(cwd, root);
    const path = join(cwd, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(path, 'utf8')) as AssetsLock;
    delete lock.assets[0]!.credit;
    writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`);

    const result = await gm(['check', 'assets'], { cwd, env: { OGM_ASSETS_ROOT: root } });

    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain(`${ORC}  missing-license-metadata`);
  });

  it('returns a BoundaryVerdict-compatible JSON refusal for a private Synty asset in a public repo', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    const used = await gm(['assets', 'use', SYNTY, '--family', 'detailed-low-poly', '--pov', 'iso'], {
      cwd,
      env: { OGM_ASSETS_ROOT: root },
    });
    expect(used.code).toBe(0);
    const result = await gm(['check', 'assets', '--publish', '--repo-visibility', 'public', '--json'], {
      cwd,
      env: { OGM_ASSETS_ROOT: root },
    });
    expect(result.code).toBe(1);
    const verdict = JSON.parse(result.out[0]!) as {
      allowed: boolean;
      reasons: Array<{ code: string; detail: string }>;
    };
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasons).toContainEqual(
      expect.objectContaining({ code: 'rights', detail: expect.stringContaining(`${SYNTY} private-in-public`) }),
    );
  });

  it('reports files under assets that are not represented by the lock', async () => {
    const cwd = tempDir();
    const root = preparedLibrary();
    await useOrc(cwd, root);
    const extra = join(cwd, 'assets/extra.png');
    mkdirSync(join(extra, '..'), { recursive: true });
    writeFileSync(extra, 'extra');
    const result = await gm(['check', 'assets'], { cwd, env: { OGM_ASSETS_ROOT: root } });
    expect(result.code).toBe(1);
    expect(result.err).toContain('assets/extra.png  unknown-id  file is not represented in assets.lock.json');
  });

  describe('--export', () => {
    it('returns a rights refusal with the asset, pack and licence for a private asset in a shareable build', async () => {
      const cwd = tempDir();
      const root = preparedLibrary();
      const options = { cwd, env: { OGM_ASSETS_ROOT: root } };
      const used = await gm(['assets', 'use', SYNTY, '--family', 'detailed-low-poly', '--pov', 'iso'], options);
      expect(used.code).toBe(0);

      const result = await gm(['check', 'assets', '--artifact', '--export', 'shareable', '--json'], options);

      expect(result.code).toBe(1);
      expect(artifactExportRightsSchema.parse(JSON.parse(result.out[0]!))).toMatchObject({
        allowed: false,
        blockers: [
          {
            kind: 'rights',
            assetId: SYNTY,
            pack: 'synty-polygon-goblin-war-camp',
            license: 'LicenseRef-synty-personal',
            reason: expect.any(String),
          },
        ],
        reasons: [
          {
            code: 'rights',
            path: 'FBX/Buildings/SM_Bld_Prop_Torch_01.fbx',
            detail: expect.stringContaining(`${SYNTY} export synty-polygon-goblin-war-camp LicenseRef-synty-personal`),
          },
        ],
      });
    });

    it.each(['personal', 'shareable'])('allows a public CC0 asset in a %s build', async (mode) => {
      const cwd = tempDir();
      const root = preparedLibrary();
      expect((await useOrc(cwd, root)).code).toBe(0);

      const result = await gm(['check', 'assets', '--artifact', '--export', mode, '--json'], {
        cwd,
        env: { OGM_ASSETS_ROOT: root },
      });

      expect(result.code).toBe(0);
      expect(artifactExportRightsSchema.parse(JSON.parse(result.out[0]!))).toEqual({
        allowed: true,
        reasons: [],
        blockers: [],
      });
    });

    it('rechecks a derived asset against the current source card even when only the derivative is locked', async () => {
      const cwd = tempDir();
      const root = preparedLibrary();
      writeBlobLock(cwd, 'door-bytes');
      const lockPath = join(cwd, 'assets.lock.json');
      const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as AssetsLock;
      const derivative = lock.assets[0]!;
      derivative.license = 'CC0-1.0';
      derivative.derived_from = [ORC];
      writeFileSync(lockPath, JSON.stringify(lock));
      const check = () =>
        gm(['check', 'assets', '--artifact', '--export', 'personal', '--json'], {
          cwd,
          env: { OGM_ASSETS_ROOT: root },
        });
      expect((await check()).code).toBe(0);

      const collectionPath = join(root, 'packs/kenney-mini-dungeon/collection.card.json');
      const collection = JSON.parse(readFileSync(collectionPath, 'utf8')) as AssetCard;
      collection.rights!.redistribution = 'none';
      collection.rights!.basis[0]!.redistribution = 'none';
      writeFileSync(collectionPath, JSON.stringify(collection));
      const result = await check();

      expect(result.code).toBe(1);
      expect(artifactExportRightsSchema.parse(JSON.parse(result.out[0]!))).toMatchObject({
        allowed: false,
        reasons: [
          {
            code: 'rights',
            path: derivative.path,
            detail: `${derivative.id} export kenney-mini-dungeon CC0-1.0: Effective rights prohibit redistribution`,
          },
        ],
      });
    });

    it.each(['missing card', 'missing library', 'changed licence', 'quarantined card'])(
      'refuses a derivative with a %s for its source',
      async (problem) => {
        const cwd = tempDir();
        const root = preparedLibrary();
        writeBlobLock(cwd, 'door-bytes');
        const lockPath = join(cwd, 'assets.lock.json');
        const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as AssetsLock;
        const derivative = lock.assets[0]!;
        derivative.license = 'CC0-1.0';
        derivative.derived_from = [ORC];
        writeFileSync(lockPath, JSON.stringify(lock));

        const sourcePath = join(root, 'packs/kenney-mini-dungeon/cards/character-orc.card.json');
        if (problem === 'missing card') rmSync(sourcePath);
        if (problem === 'changed licence' || problem === 'quarantined card') {
          const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as AssetCard;
          if (problem === 'changed licence') source.license = 'LicenseRef-caseportman-royalty-free';
          else source.status = 'quarantined';
          writeFileSync(sourcePath, JSON.stringify(source));
        }

        const result = await gm(['check', 'assets', '--artifact', '--export', 'shareable', '--json'], {
          cwd,
          env: problem === 'missing library' ? {} : { OGM_ASSETS_ROOT: root },
        });

        expect(result.code).toBe(1);
        expect(artifactExportRightsSchema.parse(JSON.parse(result.out[0]!))).toMatchObject({
          allowed: false,
          reasons: [
            {
              code: 'rights',
              path: derivative.path,
              detail: expect.stringContaining(`${derivative.id} export kenney-mini-dungeon CC0-1.0: Source ${ORC}`),
            },
          ],
        });
      },
    );

    it('checks the current Pixabay card for a legacy soundtrack source id containing underscores', async () => {
      const cwd = tempDir();
      const root = preparedLibrary();
      const collectionPath = join(root, 'packs/kenney-mini-dungeon/collection.card.json');
      const collection = JSON.parse(readFileSync(collectionPath, 'utf8')) as AssetCard;
      const sourcePath = join(root, 'packs/kenney-mini-dungeon/cards/character-orc.card.json');
      const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as AssetCard;
      const packPath = join(root, 'packs/pixabay-music-curated');
      collection.id = 't1:pixabay-music-curated@2026-11-03';
      collection.license = 'LicenseRef-Pixabay-Content-License';
      source.id = 't1:pixabay-music-curated/fixture-artist-song-116998@2026-11-03';
      source.collection = collection.id;
      source.license = collection.license;
      mkdirSync(join(packPath, 'cards'), { recursive: true });
      writeFileSync(join(packPath, 'collection.card.json'), JSON.stringify(collection));
      writeFileSync(join(packPath, 'cards/song.card.json'), JSON.stringify(source));

      writeBlobLock(cwd, 'track-bytes');
      const lockPath = join(cwd, 'assets.lock.json');
      const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as AssetsLock;
      const track = lock.assets[0]!;
      track.id = 't3:blobs/audio/soundtrack/fixture-song';
      track.license = collection.license;
      track.derived_from = ['t1:pixabay-music-curated/fixture_artist-song-116998@2026-11-03'];
      track.credit!.licenseSource = 'https://pixabay.com/service/license-summary/';
      writeFileSync(lockPath, JSON.stringify(lock));

      const check = () =>
        gm(['check', 'assets', '--artifact', '--export', 'personal', '--json'], {
          cwd,
          env: { OGM_ASSETS_ROOT: root },
        });
      expect((await check()).code).toBe(0);

      collection.rights!.redistribution = 'none';
      collection.rights!.basis[0]!.redistribution = 'none';
      writeFileSync(join(packPath, 'collection.card.json'), JSON.stringify(collection));
      const refused = await check();
      expect(refused.code).toBe(1);
      expect(refused.out[0]).toContain('Effective rights prohibit redistribution');
    });

    it.each([
      ['missing', undefined],
      ['invalid', { redistribution: 'sometimes' }],
    ])('names the asset and pack when its lock rights are %s', async (_description, rights) => {
      const cwd = tempDir();
      const root = preparedLibrary();
      expect((await useOrc(cwd, root)).code).toBe(0);
      const lockPath = join(cwd, 'assets.lock.json');
      const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as AssetsLock;
      const [asset] = lock.assets;
      writeFileSync(lockPath, JSON.stringify({ ...lock, assets: [{ ...asset, rights }] }));

      const result = await gm(['check', 'assets', '--artifact', '--export', 'shareable', '--json'], {
        cwd,
        env: { OGM_ASSETS_ROOT: root },
      });

      expect(result.code).toBe(1);
      expect(artifactExportRightsSchema.parse(JSON.parse(result.out[0]!))).toMatchObject({
        allowed: false,
        reasons: [
          {
            code: 'rights',
            path: asset!.path,
            detail: `${ORC} export kenney-mini-dungeon CC0-1.0: Asset has missing or invalid rights`,
          },
        ],
      });
    });

    it('requires an explicit lock for a built export even without web assets', async () => {
      const cwd = tempDir();
      mkdirSync(join(cwd, 'handheld'));
      writeFileSync(join(cwd, 'handheld', 'game-mini.ogmpak'), 'handheld bundle');
      expect((await gm(['check', 'assets', '--artifact'], { cwd })).code).toBe(0);

      const result = await gm(['check', 'assets', '--artifact', '--export', 'personal', '--json'], { cwd });

      expect(result.code).toBe(1);
      expect(artifactExportRightsSchema.parse(JSON.parse(result.out[0]!))).toMatchObject({
        allowed: false,
        reasons: [{ code: 'rights', path: 'assets.lock.json', detail: expect.stringContaining('export') }],
      });
    });

    it('rejects an unknown export mode as a usage error', async () => {
      const result = await gm(['check', 'assets', '--export', 'shared']);
      expect(result.code).toBe(2);
      expect(result.err[0]).toContain('--export must be personal or shareable');
    });
  });

  describe('--artifact (the API release rights check runs it in the build output)', () => {
    const DOOR = 't3:coin-hop/model/door';

    /** A build as `gm publish` uploads it: Vite chunks, wasm and gm's JSON under assets/, locked assets under a/. */
    function builtRelease(): { dir: string; planEntries: Array<Record<string, unknown>> } {
      const dir = tempDir();
      writeBlobLock(dir, 'door-bytes');
      mkdirSync(join(dir, 'assets'), { recursive: true });
      mkdirSync(join(dir, 'a'), { recursive: true });
      for (const file of [
        'index-BsCcN6rP.js',
        'KTX2Loader-UmwnRKZt.js',
        'basis_transcoder-VXdx5NbI.wasm',
        'budget.json',
      ]) {
        writeFileSync(join(dir, 'assets', file), 'bundler output');
        writeFileSync(join(dir, 'assets', `${file}.br`), 'compressed');
      }
      writeFileSync(join(dir, 'index.html'), '<script src="./assets/index-BsCcN6rP.js"></script>');
      const built = 'door-built-bytes';
      const sha256 = createHash('sha256').update(built).digest('hex');
      writeFileSync(join(dir, 'a', `${sha256}.glb`), built);
      const planEntries: Array<Record<string, unknown>> = [
        {
          sha256,
          url: `../a/${sha256}.glb`,
          bytes: built.length,
          kind: 'model',
          phase: 'boot',
          tiers: ['*'],
          ids: [DOOR],
        },
        {
          sha256: '0'.repeat(64),
          url: 'assets/index-BsCcN6rP.js',
          sourcePath: 'assets/index-BsCcN6rP.js',
          bytes: 14,
          kind: 'code',
          phase: 'boot',
          tiers: ['*'],
        },
      ];
      writePlan(dir, planEntries);
      return { dir, planEntries };
    }

    function writePlan(dir: string, entries: Array<Record<string, unknown>>): void {
      const totals = { boot: { bytes: 0, files: 0 }, ready: { bytes: 0, files: 0 }, stream: { bytes: 0, files: 0 } };
      const plan = {
        version: 1,
        gameId: 'g_1',
        buildId: 'build_1',
        built: '2026-11-29T00:00:00.000Z',
        sdkVersion: '*',
        tiers: ['desktop', 'mobile', 'low'],
        entries,
        totals: { desktop: totals, mobile: totals, low: totals },
      };
      writeFileSync(join(dir, 'assets', 'cache-plan.json'), JSON.stringify(plan));
      writeFileSync(join(dir, 'assets', 'cache-plan.json.br'), 'compressed');
    }

    const check = (cwd: string) =>
      gm(['check', 'assets', '--publish', '--artifact', '--repo-visibility', 'private', '--json'], { cwd });

    it('passes a built release: bundler output is not a licensed asset, and its a/ files are all locked', async () => {
      const { dir } = builtRelease();
      const result = await check(dir);
      expect(JSON.parse(result.out[0]!)).toEqual({ allowed: true, reasons: [] });
      expect(result.code).toBe(0);
    });

    it('refuses a planted image under a/ that the cache plan does not name', async () => {
      const { dir } = builtRelease();
      const planted = createHash('sha256').update('planted').digest('hex');
      writeFileSync(join(dir, 'a', `${planted}.png`), 'planted');
      const result = await check(dir);
      expect(result.code).toBe(1);
      expect(JSON.parse(result.out[0]!)).toMatchObject({
        allowed: false,
        reasons: [{ code: 'rights', path: `a/${planted}.png` }],
      });
    });

    it('refuses a shipped asset built from an id the lock does not hold', async () => {
      const { dir, planEntries } = builtRelease();
      const sha256 = createHash('sha256').update('sneaky').digest('hex');
      writeFileSync(join(dir, 'a', `${sha256}.png`), 'sneaky');
      writePlan(dir, [
        ...planEntries,
        {
          sha256,
          url: `../a/${sha256}.png`,
          bytes: 6,
          kind: 'sprite',
          phase: 'boot',
          tiers: ['*'],
          ids: ['t1:paid-pack/sprite/hero'],
        },
      ]);
      const result = await check(dir);
      expect(result.code).toBe(1);
      expect(JSON.parse(result.out[0]!).reasons).toEqual([
        expect.objectContaining({
          path: `a/${sha256}.png`,
          detail: expect.stringContaining('t1:paid-pack/sprite/hero unknown-id'),
        }),
      ]);
    });

    it('still applies the publish rights rules to the locked entries', async () => {
      const { dir } = builtRelease();
      const path = join(dir, 'assets.lock.json');
      const lock = JSON.parse(readFileSync(path, 'utf8')) as AssetsLock;
      lock.assets[0]!.rights.uses = ['placeholder'];
      writeFileSync(path, JSON.stringify(lock));
      const result = await check(dir);
      expect(result.code).toBe(1);
      expect(JSON.parse(result.out[0]!).reasons).toContainEqual(
        expect.objectContaining({ detail: expect.stringContaining(`${DOOR} `) }),
      );
    });

    it('refuses a build that ships assets but carries no lock', async () => {
      const { dir } = builtRelease();
      rmSync(join(dir, 'assets.lock.json'));
      const result = await check(dir);
      expect(result.code).toBe(1);
      expect(JSON.parse(result.out[0]!).reasons).toContainEqual(
        expect.objectContaining({ detail: expect.stringContaining(`${DOOR} unknown-id`) }),
      );
    });
  });

  it('emits a failed check event for an invalid lock', async () => {
    const cwd = tempDir();
    const events = join(cwd, 'events.jsonl');
    writeFileSync(join(cwd, 'assets.lock.json'), '{"version":1}\n');
    const result = await gm(['check', 'assets'], { cwd, env: { GM_EVENTS_FILE: events } });
    expect(result.code).toBe(1);
    const event = JSON.parse(readFileSync(events, 'utf8')) as { event: string; payload: { violations: number } };
    expect(event).toMatchObject({ event: 'assets.check', payload: { violations: 1 } });
  });
});
