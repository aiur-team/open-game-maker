import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { parityCheck } from '../src/look/parity-check.js';

it.each([
  { layout: 'folder game', standalone: false },
  { layout: 'standalone fork', standalone: true },
])(
  'requires passing part scores for the current head and unchanged design inputs in a $layout',
  { timeout: 60_000 },
  async ({ standalone }) => {
    const root = mkdtempSync(join(tmpdir(), 'parity-gate-'));
    const library = mkdtempSync(join(tmpdir(), 'parity-assets-'));
    const game = standalone ? root : join(root, 'blobs');
    try {
      mkdirSync(join(game, 'look', 'parity', 'board'), { recursive: true });
      mkdirSync(join(game, 'review'), { recursive: true });
      writeFileSync(
        join(game, 'review', 'decisions.json'),
        JSON.stringify({ screens: { board: { source: 'board.html', target: 'mock.png' } } }),
      );
      writeFileSync(join(game, 'board.html'), 'design');
      writeFileSync(join(library, 'art.png'), 'art');
      symlinkSync(library, join(root, 'assets-local'));
      writeFileSync(join(game, 'mock.png'), 'mock');
      const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      git('init');
      git('config', 'user.email', 'test@example.test');
      git('config', 'user.name', 'Test');
      if (standalone) writeFileSync(join(game, 'gm.manifest.json'), '{}');
      git(
        'add',
        ...['board.html', 'mock.png', 'review/decisions.json'].map((path) => relative(root, join(game, path))),
      );
      if (standalone) git('add', 'gm.manifest.json');
      git('commit', '-m', 'fixture');
      const hash = (s: string) => createHash('sha256').update(s).digest('hex');
      const score = { pass: true, ssim: 1, meanColour: 0 };
      writeFileSync(join(game, 'look/parity/board/parity-board-100x100.png'), 'sheet');
      const report = {
        version: 1,
        game: basename(game),
        screen: 'board',
        head: git('rev-parse', 'HEAD'),
        scenario: null,
        sourceHash: hash('design'),
        targetHash: hash('mock'),
        assets: {
          [`/${relative(root, join(game, 'board.html'))}`]: hash('design'),
          '/assets-local/art.png': hash('art'),
        },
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
      };
      const file = join(game, 'look', 'parity', 'board', 'parity.json');
      const screen = { name: 'board', source: 'board.html', target: 'mock.png' };
      writeFileSync(file, JSON.stringify(report));
      expect(await parityCheck(root, game, screen)).toBe(true);
      if (standalone) {
        mkdirSync(join(root, '.gm/context'), { recursive: true });
        const claim = Buffer.from(JSON.stringify({ game: 'registered-blobs' })).toString('base64url');
        writeFileSync(join(root, '.gm/context/preview.json'), JSON.stringify({ token: `${claim}.signature` }));
        expect(await parityCheck(root, game, screen)).toBe(false);
        report.game = 'registered-blobs';
        writeFileSync(file, JSON.stringify(report));
        expect(await parityCheck(root, game, screen)).toBe(true);
      }
      const { acquireSlot } = await import('@ogm/gm-verify');
      const lock = await acquireSlot({
        runtimeDir: join(game, 'look/parity/board/.gm-parity'),
        slots: 1,
        waitMs: 5_000,
      });
      try {
        expect(await parityCheck(root, game, screen)).toBe(false);
      } finally {
        lock.release();
      }
      writeFileSync(join(library, 'art.png'), 'changed');
      expect(await parityCheck(root, game, screen)).toBe(false);
      writeFileSync(join(library, 'art.png'), 'art');
      writeFileSync(join(game, 'look/parity/board/parity-board-100x100.png'), 'replacement');
      expect(await parityCheck(root, game, screen)).toBe(false);
      writeFileSync(join(game, 'look/parity/board/parity-board-100x100.png'), 'sheet');
      report.buildVerified = false;
      writeFileSync(file, JSON.stringify(report));
      expect(await parityCheck(root, game, screen)).toBe(false);
      report.buildVerified = true;
      report.frames[0]!.parts.board.delta.x = 3;
      writeFileSync(file, JSON.stringify(report));
      expect(await parityCheck(root, game, screen)).toBe(false);
      report.frames[0]!.parts.board.delta.x = 0;
      writeFileSync(file, JSON.stringify(report));
      /* A report may mask exactly what Kevin's committed decisions except: no more, no less. */
      const quote = 'use existing blobs and faces';
      const inventory = standalone ? 'docs/decisions.json' : 'docs/blobs/decisions.json';
      mkdirSync(join(root, dirname(inventory)), { recursive: true });
      const record = (exception: { screen: string; parts: string[]; quote: string }) => {
        writeFileSync(
          join(root, inventory),
          JSON.stringify([
            {
              id: 'keep-blobs',
              area: 'look',
              question: 'Approve the board design?',
              why: 'Sets the board.',
              options: [{ label: 'Approve', media: 'mock.png' }],
              recommendation: 'Approve.',
              sources: ['test'],
              ticket: null,
              status: 'answered',
              answer: `Approve: "${quote}"`,
              answered_at: '2026-12-06',
              parity_exception: exception,
            },
          ]),
        );
        git('add', inventory);
        git('commit', '-m', 'exception');
        report.head = git('rev-parse', 'HEAD');
        writeFileSync(file, JSON.stringify(report));
      };
      /* An already-approved screen keeps passing, unchanged, when another screen of the game gains an exception. */
      record({ screen: 'versus-play', parts: ['board-p1'], quote });
      expect(await parityCheck(root, game, screen)).toBe(true);
      const exception = { screen: 'board', parts: ['board'], quote };
      record(exception);
      expect(await parityCheck(root, game, screen)).toBe(false);
      writeFileSync(file, JSON.stringify({ ...report, exceptions: [{ id: 'keep-blobs', ...exception }] }));
      expect(await parityCheck(root, game, screen)).toBe(true);
      writeFileSync(join(game, 'board.html'), 'changed');
      expect(await parityCheck(root, game, screen)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(library, { recursive: true, force: true });
    }
  },
);
