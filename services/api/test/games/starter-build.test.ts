import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { AssetsLockSchema, creditsFromLock, UI_LIBRARY_LOCK_FILE, uiLibraryLockEvidence } from '@ogm/contracts';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { gameMedia } from '../../src/games/media.js';
import { installStarterBuild } from '../../src/games/starter-build.js';
import { builtFiles, ids, manifest as fixtureManifest, SHA, world } from '../builds/fixtures.js';

it('installs a private playable starter once without replacing a later build', async () => {
  const { deps } = world();
  const source = builtFiles();
  const manifest = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  writeFileSync(join(source, 'manifest.json'), JSON.stringify({ ...manifest, uiLibrary: 'ui-library/index.html' }));
  mkdirSync(join(source, 'ui-library'));
  writeFileSync(join(source, 'ui-library/index.html'), 'gallery');
  await installStarterBuild(deps, ids.game, SHA, source);
  const [build] = deps.db.select().from(schema.builds).all();
  expect(build).toMatchObject({ gameId: ids.game, gitSha: SHA, status: 'tested', artifact: 'present' });
  expect(existsSync(join(build!.artifactPath, '.complete'))).toBe(true);
  expect(readFileSync(join(build!.artifactPath, 'ui-library/index.html'), 'utf8')).toBe('gallery');
  const plan = JSON.parse(readFileSync(join(build!.artifactPath, 'assets/cache-plan.json'), 'utf8')) as {
    entries: { sourcePath?: string }[];
  };
  expect(plan.entries.some((entry) => entry.sourcePath?.startsWith('ui-library/'))).toBe(false);
  expect(readFileSync(join(build!.artifactPath, 'index.html'), 'utf8')).toContain('Fixture');
  expect(JSON.parse(readFileSync(join(build!.artifactPath, 'assets', 'manifest.json'), 'utf8'))).toMatchObject({
    version: 1,
    assets: {},
  });
  expect(deps.sqlite.prepare('SELECT latest_build_id FROM branches WHERE id = ?').get(ids.main)).toEqual({
    latest_build_id: build!.id,
  });
  await installStarterBuild(deps, ids.game, SHA, source);
  expect(deps.db.select().from(schema.builds).all()).toHaveLength(1);
});

it('exposes the installed gallery when the starter manifest exceeds the legacy read limit', async () => {
  const { deps } = world();
  const source = builtFiles();
  const uiLibrary = 'ui-library/index.html';
  writeFileSync(
    join(source, 'manifest.json'),
    JSON.stringify({ ...fixtureManifest(), uiLibrary, padding: 'x'.repeat(1024 * 1024) }),
  );
  mkdirSync(join(source, 'ui-library'));
  writeFileSync(join(source, uiLibrary), 'gallery');
  await installStarterBuild(deps, ids.game, SHA, source);

  const [build] = deps.db.select().from(schema.builds).all();
  const media = await gameMedia(deps, [ids.game], {
    principal: {
      kind: 'user',
      userId: ids.user,
      displayName: 'Creator',
      platformRole: 'none',
      capability: 'creator',
    },
    headers: new Headers(),
  });
  expect(media.get(ids.game)).toMatchObject({ uiLibrary, uiLibraryBuildId: build!.id });
});

it('preserves a runtime file at the lock path in a starter without a gallery', async () => {
  const { deps } = world();
  const source = builtFiles();
  writeFileSync(join(source, 'assets.lock.json'), '{"runtime":true}');

  await installStarterBuild(deps, ids.game, SHA, source);

  const [build] = deps.db.select().from(schema.builds).all();
  expect(readFileSync(join(build!.artifactPath, 'assets.lock.json'), 'utf8')).toBe('{"runtime":true}');
});

it('refuses a starter that loads assets from the origin root, since drafts are served under a scoped path', async () => {
  const { deps } = world();
  const source = builtFiles();
  writeFileSync(join(source, 'index.html'), '<script type="module" src="/assets/index.js"></script>');
  await expect(installStarterBuild(deps, ids.game, SHA, source)).rejects.toThrow('starter_root_assets');
  expect(deps.db.select().from(schema.builds).all()).toHaveLength(0);
});

it('refuses a starter whose declared gallery is absent', async () => {
  const { deps } = world();
  const source = builtFiles();
  const manifest = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  writeFileSync(join(source, 'manifest.json'), JSON.stringify({ ...manifest, uiLibrary: 'ui-library/missing.html' }));
  await expect(installStarterBuild(deps, ids.game, SHA, source)).rejects.toThrow('starter_manifest_invalid');
  expect(deps.db.select().from(schema.builds).all()).toHaveLength(0);
});

it.each([
  { lockLocation: 'template', built: false },
  { lockLocation: 'template', built: true },
  { lockLocation: 'starter', built: false },
  { lockLocation: 'starter', built: true },
])('handles a credited gallery with a $lockLocation lock (asset manifest: $built)', async ({ lockLocation, built }) => {
  const { deps } = world();
  const template = mkdtempSync(join(tmpdir(), 'gm-gallery-starter-'));
  const source = builtFiles(join(template, 'starter/dist'));
  const manifest = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  writeFileSync(join(source, 'manifest.json'), JSON.stringify({ ...manifest, uiLibrary: 'ui-library/index.html' }));
  mkdirSync(join(source, 'ui-library'));
  writeFileSync(join(source, 'ui-library/index.html'), 'gallery');
  const image = Buffer.from([1, 2, 3]);
  const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
  const lock = AssetsLockSchema.parse({
    version: 1,
    family: 'any',
    pov: 'side',
    assets: [
      {
        id: 't3:ui/chip',
        sha256: hash(image),
        path: 'design/ui/image.png',
        license: 'CC0',
        rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
        credit: {
          pack: 'fixture',
          title: 'Fixture',
          licenseSource: 'LICENSE',
          attribution: 'Creator',
          source: { label: 'Fixture' },
        },
        added: '2026-11-01',
      },
    ],
  });
  writeFileSync(join(lockLocation === 'starter' ? source : template, 'assets.lock.json'), JSON.stringify(lock));
  writeFileSync(join(source, 'ui-library/image.png'), image);
  writeFileSync(
    join(source, UI_LIBRARY_LOCK_FILE),
    JSON.stringify(uiLibraryLockEvidence([{ fileName: 'ui-library/image.png', source: image }], lock, hash)),
  );
  writeFileSync(join(source, 'credits.json'), JSON.stringify(creditsFromLock(lock)));
  if (!built) {
    await expect(installStarterBuild(deps, ids.game, SHA, source)).rejects.toThrow('starter_assets_require_build');
    return;
  }
  mkdirSync(join(source, 'assets'), { recursive: true });
  writeFileSync(join(source, 'assets/manifest.json'), JSON.stringify({ version: 1, tiers: [], files: {}, assets: {} }));
  await installStarterBuild(deps, ids.game, SHA, source);
  const [build] = deps.db.select().from(schema.builds).all();
  expect(JSON.parse(readFileSync(join(build!.artifactPath, 'assets.lock.json'), 'utf8'))).toMatchObject({
    assets: [{ id: 't3:ui/chip' }],
  });
});
