import { rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  discoverTagTargets,
  lockTargets,
  reconcileCounts,
  restoreSnapshot,
  snapshotTargets,
  validateWorkerCards,
} from '../src/packs/tag.js';
import type { RunJsonWorkerOptions, WorkerRecord } from '../src/packs/workers.js';
import { gm, library, tempDir } from './helpers.js';

const worker = vi.hoisted(() => ({ run: vi.fn() }));

vi.mock('../src/packs/workers.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/packs/workers.js')>();
  return { ...actual, runJsonWorker: worker.run };
});

function tagLibrary(): string {
  const root = library();
  for (const name of ['broken-no-source.card.json', 'broken-status.card.json']) {
    rmSync(join(root, 'packs/kenney-mini-dungeon/cards', name), { force: true });
  }
  return root;
}

const MUSIC = 'packs/kenney-music-loops/cards';

const NARROWED_RIGHTS = {
  uses: [],
  audience: 'private',
  redistribution: 'none',
  attribution: null,
  processing: 'local-only',
  basis: [
    {
      type: 'default',
      uses: [],
      audience: 'private',
      redistribution: 'none',
      set_by: { role: 'intake-code' },
      date: '2026-11-01',
    },
  ],
};

function emitMusic(options: RunJsonWorkerOptions): void {
  options.onRecord({
    card: `${MUSIC}/infinite-descent.card.json`,
    status: 'tagged',
    flags: ['low-confidence'],
  });
}

function successfulWorkers(): void {
  worker.run.mockImplementation(async (options: RunJsonWorkerOptions) => {
    if (options.label === 'audio cards') emitMusic(options);
    return { stderr: '', stderrTruncated: false };
  });
}

beforeEach(() => {
  worker.run.mockReset();
});

describe('gm packs tag', () => {
  it('reports worker progress before the cards are committed', async () => {
    const assetsRoot = tagLibrary();
    worker.run.mockImplementation(async (options: RunJsonWorkerOptions) => {
      if (options.label === 'audio analysis') options.onRecord({ progress: { done: 16, total: 32 } });
      if (options.label === 'audio cards') emitMusic(options);
      return { stderr: '', stderrTruncated: false };
    });

    const result = await gm(['packs', 'tag', '--kind', 'audio', '--only', 'kenney-music-loops'], {
      env: { OGM_ASSETS_ROOT: assetsRoot },
    });

    expect(result.code).toBe(0);
    expect(result.err).toContain('audio analysis: 16/32 card previews encoded');
  });

  it('runs bounded offline stages, validates cards, reconciles counts, and emits once', async () => {
    successfulWorkers();
    const assetsRoot = tagLibrary();
    const eventsFile = join(tempDir('gm-tag-events-'), 'events.jsonl');

    const result = await gm(
      ['packs', 'tag', '--kind', 'audio', '--only', 'kenney-music-loops', '--workers', '32', '--json'],
      { env: { OGM_ASSETS_ROOT: assetsRoot, GM_EVENTS_FILE: eventsFile } },
    );

    expect(result.code, result.err.join('\n')).toBe(0);
    expect(worker.run).toHaveBeenCalledTimes(2);
    const calls = worker.run.mock.calls.map(([options]) => options as RunJsonWorkerOptions);
    expect(calls.map((call) => call.label)).toEqual(['audio analysis', 'audio cards']);
    const expectedKeys = [
      'GM_EVENTS_FILE',
      'HF_HUB_OFFLINE',
      'HOME',
      'MKL_NUM_THREADS',
      'NUMEXPR_NUM_THREADS',
      'OGM_ASSETS_ROOT',
      'OGM_TORCH_THREADS',
      'OMP_NUM_THREADS',
      'OPENBLAS_NUM_THREADS',
      'PATH',
      'TOKENIZERS_PARALLELISM',
      'TRANSFORMERS_OFFLINE',
    ];
    expect(Object.keys(calls[0].env).sort()).toEqual(expectedKeys);
    expect(calls[0].env).not.toHaveProperty('OPENAI_API_KEY');
    expect(calls[0].args).toContain('--json');

    const output = result.out.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(output.some((record) => record.card === `${MUSIC}/infinite-descent.card.json`)).toBe(true);
    const summary = output.at(-1)?.summary as {
      cards: number;
      workers: { requested: number; effective: number };
    };
    expect(summary.cards).toBe(1);
    expect(summary.workers).toEqual({
      requested: 32,
      effective: Math.max(1, Math.floor(availableParallelism() / 3)),
    });
    const collection = JSON.parse(
      await readFile(join(assetsRoot, 'packs/kenney-music-loops/collection.card.json'), 'utf8'),
    ) as { collection_info: { counts: Record<string, number> } };
    expect(collection.collection_info.counts).toEqual({ audio: 2, 'audio/music/loop': 2 });
    const events = (await readFile(eventsFile, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: 'packs.tag', payload: { kind: 'audio', cards: 1 } });
  });

  it('discovers a newly imported audio pack with no cards', async () => {
    const assetsRoot = tagLibrary();
    const root = join(assetsRoot, 'packs/kenney-music-loops');
    await rm(join(root, 'cards'), { recursive: true });
    const extracted = join(root, 'test-version/extracted');
    await mkdir(extracted, { recursive: true });
    await writeFile(join(root, 'pack.json'), JSON.stringify({ current: 'test-version' }));
    await writeFile(join(extracted, 'track.wav'), 'audio');
    const { targets } = await discoverTagTargets(assetsRoot, 'audio', 'kenney-music-loops');
    expect(targets).toHaveLength(1);
    expect(targets[0].cards).toEqual([]);
  });

  it('reports a pack manifest without a collection card as a non-zero JSON result', async () => {
    const assetsRoot = tagLibrary();
    const root = join(assetsRoot, 'packs/kenney-music-loops');
    await rm(join(root, 'collection.card.json'));
    await writeFile(join(root, 'pack.json'), JSON.stringify({ current: 'test-version' }));

    const discovery = await discoverTagTargets(assetsRoot, 'audio', 'kenney-music-loops');
    expect(discovery.failures).toEqual(['kenney-music-loops: pack.json exists but collection.card.json is missing']);

    const result = await gm(['packs', 'tag', '--kind', 'audio', '--only', 'kenney-music-loops', '--json'], {
      env: { OGM_ASSETS_ROOT: assetsRoot },
    });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('collection.card.json is missing');
    expect(result.out.map((line) => JSON.parse(line))).toContainEqual({
      summary: {
        kind: 'audio',
        only: 'kenney-music-loops',
        collections: 0,
        cards: 0,
        failures: ['kenney-music-loops: pack.json exists but collection.card.json is missing'],
      },
    });
  });

  it('processes eligible packs and still exits non-zero for a missing collection card', async () => {
    successfulWorkers();
    const assetsRoot = tagLibrary();
    const missing = join(assetsRoot, 'packs/missing-collection-card');
    await mkdir(missing, { recursive: true });
    await writeFile(join(missing, 'pack.json'), JSON.stringify({ current: 'test-version' }));

    const result = await gm(['packs', 'tag', '--kind', 'audio', '--only', '*', '--json'], {
      env: { OGM_ASSETS_ROOT: assetsRoot },
    });

    expect(result.code).toBe(1);
    expect(worker.run).toHaveBeenCalled();
    const summary = JSON.parse(result.out.at(-1) ?? '{}') as { summary: Record<string, unknown> };
    expect(summary.summary).toMatchObject({
      collections: 3,
      cards: 1,
      failures: ['missing-collection-card: pack.json exists but collection.card.json is missing'],
    });
  });

  it('does not report committed cards when event publication fails', async () => {
    successfulWorkers();
    const assetsRoot = tagLibrary();
    const eventsDirectory = tempDir('gm-events-dir-');
    const result = await gm(['packs', 'tag', '--kind', 'audio', '--only', 'kenney-music-loops', '--json'], {
      env: { OGM_ASSETS_ROOT: assetsRoot, GM_EVENTS_FILE: eventsDirectory },
    });
    expect(result.code).toBe(1);
    expect(result.out.some((line) => line.includes('infinite-descent.card.json') || line.includes('summary'))).toBe(
      false,
    );
  });

  it('does not report a card from a worker that later fails', async () => {
    const assetsRoot = tagLibrary();
    worker.run.mockImplementation(async (options: RunJsonWorkerOptions) => {
      if (options.label === 'audio cards') {
        emitMusic(options);
        throw new Error('worker failed');
      }
      return { stderr: '', stderrTruncated: false };
    });
    const result = await gm(['packs', 'tag', '--kind', 'audio', '--only', 'kenney-music-loops', '--json'], {
      env: { OGM_ASSETS_ROOT: assetsRoot },
    });
    expect(result.code).toBe(1);
    expect(result.out.some((line) => line.includes('infinite-descent.card.json'))).toBe(false);
  });

  it('returns a normal error when a collection lock is held', async () => {
    const assetsRoot = tagLibrary();
    const { targets } = await discoverTagTargets(assetsRoot, 'audio', 'kenney-music-loops');
    const unlock = await lockTargets(targets);
    try {
      const result = await gm(['packs', 'tag', '--kind', 'audio', '--only', 'kenney-music-loops'], {
        env: { OGM_ASSETS_ROOT: assetsRoot },
      });
      expect(result.code).toBe(1);
      expect(result.err.join(' ')).toContain('already being tagged');
    } finally {
      await unlock();
    }
  });

  it('refuses a packs directory aliased outside the library', async () => {
    const assetsRoot = tagLibrary();
    await rm(join(assetsRoot, 'packs'), { recursive: true });
    const outside = tempDir('gm-external-packs-');
    await symlink(outside, join(assetsRoot, 'packs'));
    await expect(discoverTagTargets(assetsRoot, 'audio')).rejects.toThrow('escapes library');
  });

  it('refuses aliased cards directories and cross-collection cards', async () => {
    const assetsRoot = tagLibrary();
    const root = join(assetsRoot, 'packs/kenney-music-loops');
    const cards = join(root, 'cards');
    const cardPath = join(cards, 'infinite-descent.card.json');
    const card = JSON.parse(await readFile(cardPath, 'utf8')) as Record<string, unknown>;
    card.collection = 't1:other@v1';
    await writeFile(cardPath, JSON.stringify(card));
    await expect(discoverTagTargets(assetsRoot, 'audio', 'kenney-music-loops')).rejects.toThrow('different collection');
    await rm(cards, { recursive: true });
    await symlink(join(assetsRoot, 'packs/kenney-mini-dungeon/cards'), cards);
    await expect(discoverTagTargets(assetsRoot, 'audio', 'kenney-music-loops')).rejects.toThrow('directory symlinks');
  });

  it('refuses a symlinked card without replacing it', async () => {
    const assetsRoot = tagLibrary();
    const cards = join(assetsRoot, MUSIC);
    const link = join(cards, 'alias.card.json');
    await symlink(join(cards, 'infinite-descent.card.json'), link);
    await expect(discoverTagTargets(assetsRoot, 'audio', 'kenney-music-loops')).rejects.toThrow('card symlinks');
    expect(await readFile(link, 'utf8')).toContain('infinite-descent');
  });

  it('prevents simultaneous taggers from locking the same collection', async () => {
    const assetsRoot = tagLibrary();
    const { targets } = await discoverTagTargets(assetsRoot, 'audio', 'kenney-music-loops');
    const unlock = await lockTargets(targets);
    try {
      await expect(lockTargets(targets)).rejects.toThrow('already being tagged');
    } finally {
      await unlock();
    }
    const unlockAgain = await lockTargets(targets);
    await unlockAgain();
  });

  it.skipIf(process.platform === 'win32')('keeps the collection locked while a detached writer survives', async () => {
    const { runJsonWorker } =
      await vi.importActual<typeof import('../src/packs/workers.js')>('../src/packs/workers.js');
    const root = tempDir('gm-tag-worker-lock-');
    const targets = [{ root, slug: 'map-lock-test' }];
    const stopFile = join(root, 'stop-worker');
    const unlock = await lockTargets(targets);
    let announceReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      announceReady = resolve;
    });
    const writer = runJsonWorker({
      label: 'detached test writer',
      program: process.execPath,
      args: [
        '-e',
        `const fs = require('node:fs');
         const interval = setInterval(() => {
           if (fs.existsSync(process.argv[1])) {
             clearInterval(interval);
             clearTimeout(timeout);
           }
         }, 10);
         const timeout = setTimeout(() => process.exit(1), 5_000);
         console.log(JSON.stringify({ ready: true }));`,
        stopFile,
      ],
      cwd: root,
      env: {},
      onRecord: announceReady,
      collectionLockFd: unlock.descriptor(root),
    });
    try {
      await Promise.race([ready, writer]);
      // Closing the CLI's copy is equivalent to its descriptor closing after a crash.
      await unlock();
      await expect(lockTargets(targets)).rejects.toThrow('already being tagged');
    } finally {
      await unlock();
      await writeFile(stopFile, '');
      await writer;
    }
    const unlockAgain = await lockTargets(targets);
    await unlockAgain();
  });

  it.skipIf(process.platform === 'win32')(
    'reacquires a collection lock after its holder dies',
    async () => {
      const assetsRoot = tagLibrary();
      const { targets } = await discoverTagTargets(assetsRoot, 'audio', 'kenney-music-loops');
      const lockPath = join(targets[0]!.root, '.gm-tag.lock');
      const holder = spawn('flock', ['-n', lockPath, 'sh', '-c', 'printf locked; sleep 30'], {
        detached: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      await once(holder.stdout, 'data');
      try {
        await expect(lockTargets(targets)).rejects.toThrow('already being tagged');
      } finally {
        process.kill(-holder.pid!, 'SIGKILL');
        await once(holder, 'close');
      }
      const unlock = await lockTargets(targets);
      await unlock();
    },
    20_000,
  );

  it('does not delete existing cards if restoring a snapshot fails', async () => {
    const root = tempDir('gm-restore-');
    const existing = join(root, 'existing.card.json');
    const invalidDestination = join(root, 'directory.card.json');
    await writeFile(existing, 'still here');
    await mkdir(invalidDestination);
    await expect(
      restoreSnapshot({
        roots: [root],
        files: new Map([
          [invalidDestination, Buffer.from('cannot rename over a directory')],
          [existing, Buffer.from('original')],
        ]),
      }),
    ).rejects.toThrow();
    expect(await readFile(existing, 'utf8')).toBe('still here');
  });

  it('refuses rights-ineligible collections before spawning a worker', async () => {
    const assetsRoot = tagLibrary();
    const path = join(assetsRoot, 'packs/kenney-music-loops/collection.card.json');
    const collection = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    collection.rights = { ...(collection.rights as object), uses: ['in-game'] };
    await writeFile(path, `${JSON.stringify(collection, null, 2)}\n`);

    const result = await gm(['packs', 'tag', '--kind', 'audio', '--only', 'kenney-music-loops'], {
      env: { OGM_ASSETS_ROOT: assetsRoot },
    });

    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('effective rights do not allow local vision-input');
    expect(worker.run).not.toHaveBeenCalled();
  });

  it('hands workers only the rights-eligible collections, never the raw glob', async () => {
    successfulWorkers();
    const assetsRoot = tagLibrary();
    const path = join(assetsRoot, 'packs/sidetrax-pack-60-battle/collection.card.json');
    const collection = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    collection.rights = { ...(collection.rights as object), uses: ['in-game'] };
    await writeFile(path, `${JSON.stringify(collection, null, 2)}\n`);

    const result = await gm(['packs', 'tag', '--kind', 'audio', '--only', '*'], {
      env: { OGM_ASSETS_ROOT: assetsRoot },
    });

    expect(result.code, result.err.join('\n')).toBe(0);
    for (const [options] of worker.run.mock.calls as Array<[RunJsonWorkerOptions]>) {
      const selected = options.args.filter((_arg, index) => options.args[index - 1] === '--only');
      expect(selected).toContain('kenney-music-loops');
      expect(selected).not.toContain('*');
      expect(selected).not.toContain('sidetrax-pack-60-battle');
    }
  });

  it('fails and restores when a worker rewrites a card whose own rights exclude tagging', async () => {
    const assetsRoot = tagLibrary();
    const path = join(assetsRoot, MUSIC, 'infinite-descent.card.json');
    const card = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    card.rights = { ...NARROWED_RIGHTS };
    await writeFile(path, `${JSON.stringify(card, null, 2)}\n`);
    const before = await readFile(path);
    successfulWorkers();

    const result = await gm(['packs', 'tag', '--kind', 'audio', '--only', 'kenney-music-loops'], {
      env: { OGM_ASSETS_ROOT: assetsRoot },
    });

    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('rights exclude local vision tagging');
    expect(await readFile(path)).toEqual(before);
  });

  it('excludes cards whose explicit rights narrow inherited vision access', async () => {
    const assetsRoot = tagLibrary();
    const path = join(assetsRoot, MUSIC, 'infinite-descent.card.json');
    const card = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    card.rights = { ...NARROWED_RIGHTS };
    await writeFile(path, `${JSON.stringify(card, null, 2)}\n`);

    const discovery = await discoverTagTargets(assetsRoot, 'audio', 'kenney-music-loops');

    expect(discovery.targets).toHaveLength(1);
    expect(discovery.targets[0]?.cards.map((entry) => entry.card.id)).toEqual([
      't1:kenney-music-loops/loops/night-patrol@1.1',
    ]);
  });

  it('keeps FBX-only model cards in collection counts while excluding them from tagging', async () => {
    const assetsRoot = tagLibrary();
    const cards = join(assetsRoot, 'packs/kenney-mini-dungeon/cards');
    const fbx = JSON.parse(await readFile(join(cards, 'wall.card.json'), 'utf8')) as Record<string, unknown>;
    fbx.id = 't1:kenney-mini-dungeon/fbx-only@2.0';
    fbx.title = 'FBX only';
    fbx.status = 'measured';
    fbx.flags = ['needs-conversion'];
    const source = fbx.source as { files: Array<Record<string, unknown>> };
    source.files[0] = { ...source.files[0], path: 'Models/FBX/fbx-only.fbx', format: 'fbx' };
    await writeFile(join(cards, 'fbx-only.card.json'), `${JSON.stringify(fbx, null, 2)}\n`);
    const discovery = await discoverTagTargets(assetsRoot, 'model', 'kenney-mini-dungeon');
    expect(discovery.targets[0]?.cards.some((entry) => entry.card.id === fbx.id)).toBe(false);

    await reconcileCounts(discovery.targets, 'model');

    const collection = JSON.parse(
      await readFile(join(assetsRoot, 'packs/kenney-mini-dungeon/collection.card.json'), 'utf8'),
    ) as { collection_info: { counts: Record<string, number> } };
    expect(collection.collection_info.counts).toMatchObject({
      model: 3,
      'model/character': 1,
      'model/kit': 2,
    });
  });

  it('rejects worker changes to protected rights and source fields', async () => {
    const assetsRoot = tagLibrary();
    const { targets } = await discoverTagTargets(assetsRoot, 'audio', 'kenney-music-loops');
    const snapshot = await snapshotTargets(targets);
    const path = join(assetsRoot, MUSIC, 'infinite-descent.card.json');
    const card = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    card.rights = NARROWED_RIGHTS;
    await writeFile(path, JSON.stringify(card));
    await expect(
      validateWorkerCards(
        assetsRoot,
        targets,
        [{ card: `${MUSIC}/infinite-descent.card.json`, status: String(card.status), flags: [] }],
        snapshot,
      ),
    ).rejects.toThrow('protected fields');
  });

  it('rejects an unreported card changed by a worker', async () => {
    const assetsRoot = tagLibrary();
    const { targets } = await discoverTagTargets(assetsRoot, 'audio', 'kenney-music-loops');
    const snapshot = await snapshotTargets(targets);
    const path = join(assetsRoot, MUSIC, 'night-patrol.card.json');
    const card = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    card.title = 'Changed without a record';
    await writeFile(path, JSON.stringify(card));
    await expect(
      validateWorkerCards(
        assetsRoot,
        targets,
        [{ card: `${MUSIC}/infinite-descent.card.json`, status: 'tagged', flags: [] }],
        snapshot,
      ),
    ).rejects.toThrow('unreported');
  });

  it('rejects a model that still needs conversion', async () => {
    const assetsRoot = tagLibrary();
    const cards = join(assetsRoot, 'packs/kenney-mini-dungeon/cards');
    const fbx = JSON.parse(await readFile(join(cards, 'wall.card.json'), 'utf8')) as Record<string, unknown>;
    fbx.id = 't1:kenney-mini-dungeon/fbx-only@2.0';
    const source = fbx.source as { files: Array<Record<string, unknown>> };
    source.files[0] = { ...source.files[0], path: 'Models/FBX/fbx-only.fbx', format: 'fbx' };
    await writeFile(join(cards, 'fbx-only.card.json'), `${JSON.stringify(fbx, null, 2)}\n`);
    const { targets } = await discoverTagTargets(assetsRoot, 'model', 'kenney-mini-dungeon');
    const snapshot = await snapshotTargets(targets);

    await expect(
      validateWorkerCards(
        assetsRoot,
        targets,
        [{ card: 'packs/kenney-mini-dungeon/cards/fbx-only.card.json', status: String(fbx.status), flags: [] }],
        snapshot,
      ),
    ).rejects.toThrow('needs conversion');
  });

  it.each([
    ['traversing', '../escape.card.json'],
    ['absolute', '/tmp/escape.card.json'],
    ['wrong collection', 'packs/drive-2026-10-26-dungeon-sfx/cards/door-creak.card.json'],
  ])('rejects a %s worker card path and restores prior cards', async (_case, card) => {
    const assetsRoot = tagLibrary();
    const priorPath = join(assetsRoot, MUSIC, 'infinite-descent.card.json');
    const before = await readFile(priorPath);
    worker.run.mockImplementation(async (options: RunJsonWorkerOptions) => {
      if (options.label === 'audio cards') options.onRecord({ card, status: 'tagged', flags: [] });
      return { stderr: '', stderrTruncated: false };
    });

    const result = await gm(['packs', 'tag', '--kind', 'audio', '--only', 'kenney-music-loops'], {
      env: { OGM_ASSETS_ROOT: assetsRoot },
    });

    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('prior cards restored');
    expect(await readFile(priorPath)).toEqual(before);
  });

  it('restores an existing card byte-for-byte when a worker writes invalid JSON', async () => {
    const assetsRoot = tagLibrary();
    const cardPath = join(assetsRoot, MUSIC, 'night-patrol.card.json');
    const before = await readFile(cardPath);
    const collectionPart = join(assetsRoot, 'packs/kenney-music-loops/collection.card.json.part');
    worker.run.mockImplementation(async (options: RunJsonWorkerOptions) => {
      if (options.label === 'audio cards') {
        await writeFile(cardPath, '{broken');
        await writeFile(collectionPart, '{staged');
        options.onRecord({
          card: `${MUSIC}/night-patrol.card.json`,
          status: 'tagged',
          flags: [],
        } satisfies WorkerRecord);
      }
      return { stderr: '', stderrTruncated: false };
    });

    const result = await gm(['packs', 'tag', '--kind', 'audio', '--only', 'kenney-music-loops'], {
      env: { OGM_ASSETS_ROOT: assetsRoot },
    });

    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('prior cards restored');
    expect(await readFile(cardPath)).toEqual(before);
    await expect(readFile(collectionPart)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
