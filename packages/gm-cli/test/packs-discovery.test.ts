import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { gm, library, tempDir } from './helpers.js';
import { filterLicensedItems } from '../src/packs/license-map.js';
import { discoverPacks, terminalText } from '../src/packs/discovery.js';
import { buildIndex } from '@ogm/asset-cards';
import { packMetadata, settingsFromNames } from '../src/packs/pack-metadata.js';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('pack discovery', () => {
  it('does not derive settings across unrelated names or from inn suffixes', () => {
    expect(settingsFromNames(['medieval', 'village', 'finn'])).toEqual([]);
    expect(settingsFromNames(['medieval-village', 'the_inn'])).toEqual(['medieval-village', 'tavern']);
  });
  it('uses the curated perspective of a known sprite set', () => {
    const card = packMetadata({
      id: 'limezu-modern-interiors',
      title: 'Modern Interiors',
      top: 'packs',
      version: '1',
      items: [{ kind: 'sprite', path: 'sprites/room.png' }],
      sceneSources: [],
      prefabSources: [],
    });
    expect(card.cameras).toEqual(['top-down']);
  });

  it('escapes terminal and direction controls in untrusted output', () => {
    expect(terminalText('scene\u001b]52;data\u202e')).toBe('scene\\u{1b}]52;data\\u{202e}');
  });
  it('records explicitly named 2D views and GLB scenes', () => {
    const card = packMetadata({
      id: 'new-pack',
      title: 'Top_Down Village',
      top: 'packs',
      version: '1',
      items: [{ kind: 'sprite', path: 'sprites/hero.png' }],
      sceneSources: ['scenes/demo.glb', 'village.umap'],
      prefabSources: [],
    });
    expect(card.cameras).toEqual(['top-down']);
    expect(card.scenes?.[0]).toMatchObject({ engine: 'glb', path: 'packs/new-pack/1/extracted/scenes/demo.glb' });
    expect(card.scenes?.[1]).toMatchObject({ engine: 'unreal', path: 'packs/new-pack/1/extracted/village.umap' });
  });
  it('does not offer collections without effective in-game rights', async () => {
    const root = library();
    roots.push(root);
    const index = await buildIndex(root);
    const card = index.collections['t1:kenney-mini-dungeon@2.0'];
    expect(card).toBeDefined();
    card!.resolved.rights.uses = ['vision-input'];
    expect(discoverPacks(index, {}).map((pack) => pack.id)).not.toContain(card!.id);
  }, 120_000);
  it('does not expose scene sources under a mixed-license collection', async () => {
    const root = tempDir('pack-scene-rights-');
    roots.push(root);
    await writeFile(join(root, 'scene.unity'), 'scene data');
    const dropped = await filterLicensedItems(
      root,
      [],
      { 'scene.unity': { license: 'CC-BY-4.0', attribution: 'Artist' } },
      ['scene.unity'],
    );
    expect(dropped).toContain('scene.unity: scene source needs per-file rights');
    await expect(readFile(join(root, 'scene.unity'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('finds a pack by its tagged pov fit and settings, as the New Game form offers it', async () => {
    const root = library();
    roots.push(root);
    const index = await buildIndex(root);
    const card = index.collections['t1:kenney-mini-dungeon@2.0']!;
    delete card.cameras;
    delete card.settings;
    card.resolved.pov_fit = ['iso'];
    card.resolved.settings = ['crypt'];
    const ids = (filters: Parameters<typeof discoverPacks>[1]) => discoverPacks(index, filters).map((pack) => pack.id);
    expect(ids({ camera: 'isometric', setting: 'crypt' })).toContain(card.id);
    expect(ids({ camera: 'side' })).not.toContain(card.id);
  }, 120_000);
  it('indexes collection metadata and filters packs and scenes', async () => {
    const root = library();
    roots.push(root);
    const path = join(root, 'packs/kenney-mini-dungeon/collection.card.json');
    const card = JSON.parse(await readFile(path, 'utf8'));
    Object.assign(card, {
      style_family: 'isometric-2d',
      cameras: ['isometric'],
      settings: ['tavern'],
      scenes: [
        {
          path: 'packs/kenney-mini-dungeon/demo\u001b]52.unity',
          engine: 'unity',
          settings: ['tavern'],
          preview: 'previews/tavern\u202e.webp',
        },
        {
          path: 'packs/kenney-mini-dungeon/second.unity',
          engine: 'unity',
          settings: ['tavern'],
          preview: null,
        },
      ],
    });
    await writeFile(path, JSON.stringify(card));
    const env = { OGM_ASSETS_ROOT: root };
    const found = await gm(['packs', 'search', '--camera', 'isometric', '--setting', 'tavern', '--json'], { env });
    expect(found.code, found.err.join('\n')).toBe(0);
    expect(found.out.map((line) => JSON.parse(line).id)).toContain(card.id);
    const zeroPacks = await gm(['packs', 'search', '--setting', 'tavern', '--limit', '0', '--json'], { env });
    expect(zeroPacks.code, zeroPacks.err.join('\n')).toBe(0);
    expect(zeroPacks.out).toEqual([]);
    const styleHit = await gm(['packs', 'search', '--style', 'isometric-2d', '--json'], { env });
    expect(styleHit.code, styleHit.err.join('\n')).toBe(0);
    expect(styleHit.out.map((line) => JSON.parse(line).id)).toContain(card.id);
    for (const [flag, value] of [
      ['--style', 'pixel-art'],
      ['--setting', 'castle'],
    ] as const) {
      const result = await gm(['packs', 'search', flag, value, '--json'], { env });
      expect(result.code, result.err.join('\n')).toBe(0);
      expect(result.out.map((line) => JSON.parse(line).id)).not.toContain(card.id);
    }
    const missed = await gm(['packs', 'search', '--camera', 'first-person', '--style', 'isometric-2d', '--json'], {
      env,
    });
    expect(missed.out).toEqual([]);
    const scenes = await gm(['packs', 'scenes', '--setting', 'tavern', '--json'], { env });
    expect(scenes.code, scenes.err.join('\n')).toBe(0);
    expect(scenes.out.map((line) => JSON.parse(line))).toContainEqual({ pack: card.id, ...card.scenes[0] });
    const oneScene = await gm(['packs', 'scenes', '--setting', 'tavern', '--limit', '1', '--json'], { env });
    expect(oneScene.code, oneScene.err.join('\n')).toBe(0);
    expect(oneScene.out).toHaveLength(1);
    const otherScenes = await gm(['packs', 'scenes', '--setting', 'castle', '--json'], { env });
    expect(otherScenes.code, otherScenes.err.join('\n')).toBe(0);
    expect(otherScenes.out.map((line) => JSON.parse(line).pack)).not.toContain(card.id);
    expect(scenes.out.join('')).not.toContain('\u202e');
    expect(scenes.out.join('')).toContain('\\u202e');
    const terminal = await gm(['packs', 'scenes', '--setting', 'tavern'], { env });
    expect(terminal.out.join('')).not.toContain('\u001b');
    expect(terminal.out.join('')).toContain('\\u{1b}');
  }, 120_000);

  it('retains Unity scenes and prefabs on import', async () => {
    const root = tempDir('packs-discovery-');
    roots.push(root);
    const input = join(root, 'input');
    await mkdir(input);
    await writeFile(join(input, 'tavern.unity'), 'scene data');
    await writeFile(join(input, 'tavern.prefab'), 'prefab data');
    await writeFile(join(input, 'tavern.unity.meta'), 'guid: example');
    const result = await gm(
      [
        'packs',
        'import',
        input,
        '--id',
        'test-tavern',
        '--version',
        '1',
        '--style',
        'detailed-low-poly',
        '--cameras',
        'first-person,side',
        '--json',
      ],
      {
        env: { OGM_ASSETS_ROOT: root },
      },
    );
    expect(result.code, result.err.join('\n')).toBe(0);
    const card = JSON.parse(await readFile(join(root, 'packs/test-tavern/collection.card.json'), 'utf8'));
    expect(card.style_family).toBe('detailed-low-poly');
    expect(card.cameras).toEqual(['first-person', 'side']);
    expect(card.scenes).toEqual([
      { path: 'packs/test-tavern/1/extracted/tavern.unity', engine: 'unity', settings: ['tavern'], preview: null },
    ]);
    expect(card.prefabs).toEqual(['packs/test-tavern/1/extracted/tavern.prefab']);
    expect(await readFile(join(root, card.scenes[0].path), 'utf8')).toBe('scene data');
    expect(await readFile(join(root, `${card.scenes[0].path}.meta`), 'utf8')).toBe('guid: example');
    const mismatch = await gm(
      ['packs', 'import', input, '--id', 'test-tavern', '--version', '1', '--style', 'pixel-art'],
      { env: { OGM_ASSETS_ROOT: root } },
    );
    expect(mismatch.code).toBe(2);
    expect(mismatch.err.join('\n')).toContain('different discovery metadata');
    const invalid = await gm(['packs', 'import', input, '--id', 'other', '--style', ''], {
      env: { OGM_ASSETS_ROOT: root },
    });
    expect(invalid.code).toBe(2);
    expect(invalid.err.join('\n')).toContain('unknown style family');
  }, 120_000);

  it('rejects adding an isometric view to an identical import without one', async () => {
    const root = tempDir('packs-no-view-');
    roots.push(root);
    const input = join(root, 'input');
    await mkdir(input);
    await sharp({ create: { width: 16, height: 16, channels: 4, background: '#ff00ffff' } })
      .png()
      .toFile(join(input, 'sprite.png'));
    const args = ['packs', 'import', input, '--id', 'test-view', '--version', '1'];
    const options = { env: { OGM_ASSETS_ROOT: root } };
    const first = await gm(args, options);
    expect(first.code, first.err.join('\n')).toBe(0);

    const mismatch = await gm([...args, '--style', 'isometric-2d'], options);
    expect(mismatch.code).toBe(2);
    expect(mismatch.err.join('\n')).toContain('different discovery metadata');
  }, 120_000);

  it('keeps migrated isometric packs discoverable and mixed-view imports repeatable', async () => {
    const root = tempDir('packs-legacy-view-search-');
    roots.push(root);
    const input = join(root, 'input');
    await mkdir(input);
    await sharp({ create: { width: 16, height: 16, channels: 4, background: '#ff00ffff' } })
      .png()
      .toFile(join(input, 'sprite.png'));
    const options = { env: { OGM_ASSETS_ROOT: root } };
    const imported = await gm(
      [
        'packs',
        'import',
        input,
        '--id',
        'test-view',
        '--version',
        '1',
        '--style',
        'isometric-2d',
        '--license',
        'CC0-1.0',
      ],
      options,
    );
    expect(imported.code, imported.err.join('\n')).toBe(0);

    const found = await gm(['packs', 'search', '--style', 'isometric-2d', '--json'], options);
    expect(found.code, found.err.join('\n')).toBe(0);
    expect(found.out.map((line) => JSON.parse(line).id)).toContain('t1:test-view@1');

    const mixedArgs = [
      'packs',
      'import',
      input,
      '--id',
      'mixed-view',
      '--version',
      '1',
      '--style',
      'isometric-2d',
      '--cameras',
      'isometric,top-down',
    ];
    const mixed = await gm(mixedArgs, options);
    expect(mixed.code, mixed.err.join('\n')).toBe(0);
    const repeated = await gm(mixedArgs, options);
    expect(repeated.code, repeated.err.join('\n')).toBe(0);
    const card = JSON.parse(await readFile(join(root, 'packs/mixed-view/collection.card.json'), 'utf8'));
    expect(card.collection_info.drawn_view).toBeUndefined();
  }, 120_000);

  it('reimports the same legacy perspective without a metadata conflict', async () => {
    const root = tempDir('packs-legacy-view-');
    roots.push(root);
    const input = join(root, 'input');
    await mkdir(input);
    await writeFile(join(input, 'scene.unity'), 'scene data');
    await sharp({ create: { width: 16, height: 16, channels: 4, background: '#ff00ffff' } })
      .png()
      .toFile(join(input, 'sprite.png'));
    const args = ['packs', 'import', input, '--id', 'test-view', '--version', '1', '--style', 'isometric-2d'];
    const options = { env: { OGM_ASSETS_ROOT: root } };
    const first = await gm(args, options);
    expect(first.code, first.err.join('\n')).toBe(0);
    const card = JSON.parse(await readFile(join(root, 'packs/test-view/collection.card.json'), 'utf8'));
    expect(card.style_family).toBeUndefined();
    expect(card.collection_info.drawn_view).toBe('iso');
    expect(
      JSON.parse(await readFile(join(root, 'packs/test-view/cards/sprite.card.json'), 'utf8')).sprite.drawn_view,
    ).toBe('iso');
    const taxonomyPath = join(root, 'packs/test-view/taxonomy.v1.json');
    const before = JSON.parse(await readFile(taxonomyPath, 'utf8')) as { source: string; assets: { id: string }[] };
    const updatedArgs = [...args, '--title', 'Updated view'];
    const again = await gm(updatedArgs, options);
    expect(again.code, again.err.join('\n')).toBe(0);
    const after = JSON.parse(await readFile(taxonomyPath, 'utf8')) as { source: string; assets: { id: string }[] };
    expect(after.source).not.toBe(before.source);
    expect(after.assets.map((asset) => asset.id)).toEqual(before.assets.map((asset) => asset.id));
    await rm(taxonomyPath);
    const restored = await gm(updatedArgs, options);
    expect(restored.code, restored.err.join('\n')).toBe(0);
    expect(JSON.parse(await readFile(taxonomyPath, 'utf8')).source).toBe(after.source);
    await rm(taxonomyPath);
    await mkdir(taxonomyPath);
    const obstructed = await gm([...args, '--title', 'Retried view', '--json'], options);
    expect(obstructed.code, obstructed.err.join('\n')).toBe(0);
    expect(JSON.parse(obstructed.out[0])).toMatchObject({
      status: 'quarantined',
      taxonomy_error: expect.stringContaining('taxonomy.v1.json'),
    });
    expect(JSON.parse(await readFile(join(root, 'packs/test-view/collection.card.json'), 'utf8')).title).toBe(
      'Retried view',
    );
  }, 240_000);
});
