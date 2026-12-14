import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, it } from 'vitest';
import { gm, tempDir } from './helpers.js';

it(
  'reports missing parity and accepts current passing evidence for a sourced screen',
  { timeout: 60_000 },
  async () => {
    const root = tempDir('gm-parity-look-');
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    git('init');
    mkdirSync(join(root, 'review'));
    writeFileSync(join(root, 'gm.manifest.json'), '{}');
    writeFileSync(join(root, 'design.html'), 'design');
    writeFileSync(join(root, 'target.png'), 'mock');
    writeFileSync(
      join(root, 'review/decisions.json'),
      JSON.stringify({ screens: { board: { target: 'target.png', source: 'design.html' } } }),
    );
    git('add', '-A');
    git('commit', '-m', 'fixture');
    const result = async () => {
      const run = await gm(['look', 'check', '--all', '--json'], { cwd: root });
      return JSON.parse(run.out.join('\n')).stills.find((item: { path: string }) => item.path.endsWith('/parity.json'));
    };
    expect(await result()).toMatchObject({ status: 'warning', detail: expect.stringContaining('parity') });
    const score = { pass: true, ssim: 1, meanColour: 0 };
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    const path = join(root, 'look/parity/board');
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'parity-board-100x100.png'), 'sheet');
    writeFileSync(
      join(path, 'parity.json'),
      JSON.stringify({
        version: 1,
        game: basename(root),
        screen: 'board',
        head: git('rev-parse', 'HEAD'),
        scenario: null,
        sourceHash: hash('design'),
        targetHash: hash('mock'),
        assets: { '/design.html': hash('design') },
        buildVerified: true,
        errors: [],
        pass: true,
        frames: [
          {
            width: 100,
            height: 100,
            sheet: 'parity-board-100x100.png',
            sheetHash: hash('sheet'),
            pass: true,
            image: score,
            parts: { board: { pass: true, image: score, delta: { x: 0, y: 0, w: 0, h: 0 } } },
          },
        ],
      }),
    );
    expect(await result()).toMatchObject({ status: 'pass' });
  },
);
