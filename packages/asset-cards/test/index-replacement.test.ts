import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

const gate = vi.hoisted(() => ({ started: () => {}, release: Promise.resolve() as Promise<void> }));
vi.mock('../src/index-json.js', () => ({
  readIndexJson: async (path: string) => {
    const snapshot = JSON.parse(await readFile(path, 'utf8'));
    gate.started();
    await gate.release;
    return snapshot;
  },
  writeIndexJson: vi.fn(),
}));

it('does not treat an index replaced during parsing as fresh', async () => {
  const { isStale } = await import('../src/build.js');
  const root = await mkdtemp(join(tmpdir(), 'index-replacement-'));
  try {
    await mkdir(join(root, 'index'));
    const index = { version: 4, cards: [], collections: {}, soundSets: [], errors: [], inputs: [] };
    const path = join(root, 'index', 'cards.index.json');
    await writeFile(path, JSON.stringify(index));
    let started!: () => void;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      started = resolve;
    });
    gate.started = started;
    gate.release = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stale = isStale(root);
    await waiting;
    const replacement = join(root, 'index', 'replacement');
    await writeFile(replacement, JSON.stringify({ ...index, built: 'new' }));
    await rename(replacement, path);
    release();
    expect(await stale).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
