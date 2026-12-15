import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

import { FIXTURE } from './helpers.js';
import { ATLAS_COLLECTION_ID, atlasDatabasePath, buildAtlasDatabase } from '../src/index.js';

it('backfills a fresh catalogue by asset id without rewriting its inputs or replacing an output', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'taxonomy-backfill-'));
  const root = join(scratch, 'library');
  const output = join(scratch, 'taxonomy.sqlite');
  const script = fileURLToPath(new URL('../dist/taxonomy-backfill.js', import.meta.url));
  try {
    cpSync(FIXTURE, root, { recursive: true });
    rmSync(join(root, 'packs/kenney-mini-dungeon/cards/broken-no-source.card.json'));
    rmSync(join(root, 'packs/kenney-mini-dungeon/cards/broken-status.card.json'));
    const texture = JSON.parse(
      readFileSync(join(root, 'packs/kenney-prototype-textures/cards/dark/texture-01.card.json'), 'utf8'),
    );
    texture.id = 't1:kenney-mini-dungeon/surface@2.0';
    texture.collection = 't1:kenney-mini-dungeon@2.0';
    writeFileSync(join(root, 'packs/kenney-mini-dungeon/cards/surface.card.json'), JSON.stringify(texture));
    const voicePath = join(root, 'packs/kenney-rpg-audio/cards/book-open.card.json');
    const voice = JSON.parse(readFileSync(voicePath, 'utf8'));
    voice.subkind = 'voice/dialogue';
    writeFileSync(voicePath, JSON.stringify(voice));
    const originalCollection = JSON.parse(
      readFileSync(join(root, 'packs/kenney-mini-dungeon/collection.card.json'), 'utf8'),
    );
    const atlasCollection = {
      ...originalCollection,
      id: ATLAS_COLLECTION_ID,
      title: 'Atlas',
      describe: { ...originalCollection.describe, style_family: 'isometric-2d' },
      collection_info: { ...originalCollection.collection_info, vendor: 'angais', version: '1.4m' },
    };
    const atlasRoot = join(root, 'packs/angais-pixel-art-atlas');
    mkdirSync(atlasRoot, { recursive: true });
    writeFileSync(join(atlasRoot, 'collection.card.json'), JSON.stringify(atlasCollection));
    buildAtlasDatabase(atlasDatabasePath(root), {
      captions: ['potion icon', 'green goblin'],
      subjects: ['potion', 'goblin'],
      storageFiles: [{ path: 'tokens.npy', sha256: `sha256:${'a'.repeat(64)}`, bytes: 1, format: 'npy' }],
    });
    // Like the real atlas, a WAL database: closed cleanly, its first reader creates the -wal and -shm files.
    const wal = new DatabaseSync(atlasDatabasePath(root));
    wal.exec('PRAGMA journal_mode = WAL');
    wal.close();
    const uncarded = join(root, 'packs/uncarded/1/extracted/unowned');
    mkdirSync(uncarded, { recursive: true });
    writeFileSync(join(uncarded, 'bonus.png'), 'fixture image');
    writeFileSync(
      join(root, 'packs/uncarded/collection.card.json'),
      JSON.stringify({
        ...originalCollection,
        id: 't1:uncarded@1',
        describe: { ...originalCollection.describe, style_family: 'isometric-2d', pov_fit: ['iso', 'topdown'] },
        collection_info: { ...originalCollection.collection_info, vendor: 'uncarded', version: '1' },
      }),
    );
    writeFileSync(
      join(root, 'packs/uncarded/pack.json'),
      JSON.stringify({
        versions: { '1': { usage_rights: { uses: ['in-game'], audience: 'public', redistribution: 'free' } } },
      }),
    );
    const catalogue = JSON.stringify({
      packs: [
        { id: 'kenney-mini-dungeon', version: '2.0' },
        { id: 'kenney-rpg-audio', version: '1.0' },
        { id: 'uncarded', version: '1' },
        { id: 'angais-pixel-art-atlas', version: '1.4m' },
      ],
    });
    writeFileSync(join(root, 'catalog.json'), catalogue);
    execFileSync(process.execPath, [script, root, output], { timeout: 120_000 });
    expect(readFileSync(join(root, 'catalog.json'), 'utf8')).toBe(catalogue);
    const db = new DatabaseSync(output, { readOnly: true });
    try {
      const count = db.prepare('SELECT count(*) AS count FROM assignments').get() as { count: number };
      const row = db.prepare("SELECT value FROM metadata WHERE key = 'coverage'").get() as { value: string };
      const report = JSON.parse(row.value) as { total: number; cardErrors: number };
      expect(count.count).toBeGreaterThan(0);
      expect(report).toMatchObject({ total: count.count, cardErrors: 0 });
      const assignment = (id: string) => {
        const value = db.prepare('SELECT value FROM assignments WHERE id = ?').get(id) as { value: string } | undefined;
        return value ? JSON.parse(value.value) : undefined;
      };
      expect(assignment('t1:kenney-mini-dungeon/character-orc@2.0')).toMatchObject({ content: 'monsters' });
      expect(assignment('t1:kenney-mini-dungeon/surface@2.0')).toMatchObject({ type: 'visual' });
      expect(assignment('t1:kenney-rpg-audio/audio/book-open@1.0')).toMatchObject({
        type: 'audio',
        audioKind: 'voice',
      });
      const hash = createHash('sha256').update('unowned/bonus.png').digest('hex').slice(0, 24);
      expect(assignment(`t1:uncarded/file-${hash}@1`)).toMatchObject({ type: 'visual', views: [] });
      expect(assignment('t1:angais-pixel-art-atlas/sprites/0@1.4m')).toMatchObject({ content: 'items', views: [] });
      expect(assignment('t1:angais-pixel-art-atlas/sprites/1@1.4m')).toMatchObject({ content: 'monsters' });
    } finally {
      db.close();
    }
    expect(() => execFileSync(process.execPath, [script, root, output], { stdio: 'ignore' })).toThrow();
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}, 120_000);

it('backfills voice, verified LimeZu views and per-sheet SmallScaleInt content exactly once', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'taxonomy-gaps-'));
  const root = join(scratch, 'library');
  const output = join(scratch, 'taxonomy.sqlite');
  const ssi = 'smallscaleint-2d-desert-fantasy-tileset';
  const limezu = 'limezu-modern-exteriors';
  const packs = [
    {
      id: ssi,
      files: [
        'Characters/Player/Walk.png',
        'Environment/Sprites/Ground G4_E.png',
        'Environment/Sprites/Chest A1_E.png',
        'Environment/Sprites/Misc B4_E.png',
      ],
    },
    { id: limezu, files: ['Wall.png'] },
    { id: 'recorded-voices', files: ['Dialogue/Line.wav'] },
  ];
  try {
    for (const pack of packs) {
      const dir = join(root, 'packs', pack.id);
      for (const file of pack.files) {
        const path = join(dir, '1', 'extracted', file);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, 'fixture');
      }
      writeFileSync(
        join(dir, 'pack.json'),
        JSON.stringify({
          versions: {
            '1': {
              usage_rights: { uses: ['in-game'], audience: 'private', redistribution: 'in-build' },
            },
          },
        }),
      );
    }
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: packs.map(({ id }) => ({ id, version: '1' })) }));
    const script = fileURLToPath(new URL('../dist/taxonomy-backfill.js', import.meta.url));
    execFileSync(process.execPath, [script, root, output], { timeout: 120_000 });
    const db = new DatabaseSync(output, { readOnly: true });
    try {
      const assignment = (pack: string, file: string) => {
        const hash = createHash('sha256').update(file).digest('hex').slice(0, 24);
        const row = db.prepare('SELECT value FROM assignments WHERE id = ?').get(`t1:${pack}/file-${hash}@1`) as {
          value: string;
        };
        return JSON.parse(row.value);
      };
      expect(db.prepare('SELECT count(*) AS count FROM assignments').get()).toEqual({ count: 6 });
      expect(assignment(ssi, packs[0]!.files[0]!).content).toBe('characters');
      expect(assignment(ssi, packs[0]!.files[1]!).content).toBe('environment');
      expect(assignment(ssi, packs[0]!.files[2]!).content).toBe('items');
      expect(assignment(ssi, packs[0]!.files[3]!).content).toBeNull();
      expect(assignment(limezu, 'Wall.png').views).toEqual(['topdown']);
      expect(assignment('recorded-voices', 'Dialogue/Line.wav').audioKind).toBe('voice');
    } finally {
      db.close();
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}, 120_000);

it('reports invalid cards without publishing an incomplete backfill', () => {
  const root = mkdtempSync(join(tmpdir(), 'taxonomy-backfill-invalid-'));
  const output = join(root, 'taxonomy.sqlite');
  const script = fileURLToPath(new URL('../dist/taxonomy-backfill.js', import.meta.url));
  try {
    cpSync(FIXTURE, root, { recursive: true });
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', version: '2.0' }] }),
    );
    let failure: { stdout?: Buffer } | undefined;
    try {
      execFileSync(process.execPath, [script, root, output], { timeout: 120_000, stdio: 'pipe' });
    } catch (error) {
      failure = error as { stdout?: Buffer };
    }
    expect(failure).toBeDefined();
    const report = JSON.parse(failure!.stdout!.toString('utf8').trim().split('\n').at(-1)!);
    expect(report).toMatchObject({ output: null, cardErrors: expect.any(Number) });
    expect(report.cardErrors).toBeGreaterThan(0);
    expect(existsSync(output)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 120_000);

it('names the changed input so an operator can tell what to hold still before retrying', () => {
  const root = mkdtempSync(join(tmpdir(), 'taxonomy-backfill-changed-'));
  const output = join(root, 'taxonomy.sqlite');
  const script = fileURLToPath(new URL('../dist/taxonomy-backfill.js', import.meta.url));
  try {
    cpSync(FIXTURE, root, { recursive: true });
    const catalog = join(root, 'catalog.json');
    writeFileSync(catalog, JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', version: '2.0' }] }));
    // Rewrites the catalogue between the first fingerprint and the final check.
    const preload = `import { appendFileSync } from 'node:fs';
      const log = console.error;
      console.error = (line) => {
        if (line.endsWith('assigning assets')) appendFileSync(${JSON.stringify(catalog)}, ' ');
        log(line);
      };`;
    const run = () =>
      execFileSync(
        process.execPath,
        ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, script, root, output],
        { timeout: 120_000, stdio: 'pipe' },
      );
    expect(run).toThrow(/Library changed during backfill \(.*catalog\.json/u);
    expect(existsSync(output)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 120_000);
