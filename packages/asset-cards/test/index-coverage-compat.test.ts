import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { buildIndex, writeIndex } from '../src/index.js';
import { FIXTURE, libraryCopy } from './helpers.js';

it('accepts the runtime index inventory in the Python music coverage check', async () => {
  const root = libraryCopy();
  try {
    const cards = join(root, 'packs', 'order-test', 'cards');
    mkdirSync(join(cards, 'a'), { recursive: true });
    writeFileSync(join(cards, 'a.card.json'), '{}');
    writeFileSync(join(cards, 'a', 'child.card.json'), '{}');
    const ignored = join(root, 'packs', 'ignored-test', 'cards');
    mkdirSync(ignored, { recursive: true });
    writeFileSync(join(ignored, '.indexignore'), '');
    writeFileSync(join(ignored, 'ignored.card.json'), '{}');
    const inspiration = join(root, 'inspiration', 'order-test', 'cards');
    mkdirSync(inspiration, { recursive: true });
    writeFileSync(join(inspiration, 'item.card.json'), '{}');
    const index = await buildIndex(root);
    const indexPath = await writeIndex(root, index);
    const script = fileURLToPath(new URL('../../../scripts/py/audio/card_coverage.py', import.meta.url));
    const program = [
      'import importlib.util,json,pathlib,sys',
      'spec=importlib.util.spec_from_file_location("coverage",sys.argv[1])',
      'module=importlib.util.module_from_spec(spec); spec.loader.exec_module(module)',
      'root=pathlib.Path(sys.argv[2]); path=pathlib.Path(sys.argv[3])',
      'sys.exit(0 if module.index_is_fresh(root,json.loads(path.read_text()),path) else 1)',
    ].join(';');
    expect(() => execFileSync('python3', ['-I', '-c', program, script, root, indexPath])).not.toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it('passes the complete music coverage command with a runtime-built index', async () => {
  const root = mkdtempSync(join(tmpdir(), 'music-coverage-'));
  try {
    const pack = join(root, 'packs', 'kenney-music-loops');
    const cards = join(pack, 'cards');
    const extracted = join(pack, '1.1', 'extracted', 'Loops');
    mkdirSync(cards, { recursive: true });
    mkdirSync(extracted, { recursive: true });
    writeFileSync(join(pack, 'pack.json'), JSON.stringify({ current: '1.1' }));
    cpSync(join(FIXTURE, 'packs', 'kenney-music-loops', 'collection.card.json'), join(pack, 'collection.card.json'));
    const source = Buffer.from('synthetic audio');
    const hash = `sha256:${createHash('sha256').update(source).digest('hex')}`;
    writeFileSync(join(extracted, 'Infinite Descent.ogg'), source);
    const cardPath = fileURLToPath(
      new URL('../../../packages/contracts/fixtures/cards/audio-music-kenney-infinite-descent.json', import.meta.url),
    );
    const card = JSON.parse(readFileSync(cardPath, 'utf8'));
    card.source.files[0].sha256 = hash;
    card.source.files[0].bytes = source.length;
    card.source.content_hash = hash;
    card.describe.genre = ['ambient'];
    card.describe.instruments = ['piano'];
    card.describe.keywords = ['dark'];
    card.audio.energy = 0.5;
    card.audio.loopable = true;
    writeFileSync(join(cards, 'track.card.json'), JSON.stringify(card));
    const indexPath = await writeIndex(root, await buildIndex(root));
    const script = fileURLToPath(new URL('../../../scripts/py/audio/card_coverage.py', import.meta.url));
    const output = execFileSync(
      'python3',
      ['-I', script, '--packs', join(root, 'packs'), '--check-index', indexPath, '--min', '1', '--json'],
      { encoding: 'utf8' },
    );
    const report = JSON.parse(output);
    expect(report.incomplete_packs).toEqual([]);
    expect(report.total.kinds.music).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
