import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { exceptionRects, maskImage, parityExceptions } from '../src/look/parity-exceptions.js';
import { scoreParityFrame } from '../src/look/parity-parts.js';

/* Kevin approved the Blobs versus design but kept the game's own blobs and faces (2026-12-06 17:42Z). */
const QUOTE = 'already approved (except use existing blobs and faces';
const decision = (overrides: Record<string, unknown> = {}) => ({
  id: 'versus-design-keep-blobs',
  area: 'look',
  question: 'Approve the versus design?',
  why: 'Sets the versus board and HUD.',
  options: [{ label: 'Approve', media: 'review/design-source/versus-board.png' }],
  recommendation: 'Approve.',
  sources: ['og#1410'],
  ticket: 1410,
  status: 'answered',
  answer: `Approve: "${QUOTE}"`,
  answered_at: '2026-12-06T17:42:00Z',
  parity_exception: { screen: 'versus-play', parts: ['board-p1', 'board-p2', 'next'], quote: QUOTE },
  ...overrides,
});

const roots: string[] = [];
function inventory(entries: unknown[]): string {
  const root = mkdtempSync(join(tmpdir(), 'parity-exceptions-'));
  roots.push(root);
  mkdirSync(join(root, 'docs', 'blobs'), { recursive: true });
  writeFileSync(join(root, 'docs', 'blobs', 'decisions.json'), JSON.stringify(entries));
  return root;
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/* A 20x20 frame where only the board's pixels differ, as when the game keeps its own blob art. */
const board = { x: 2, y: 2, w: 8, h: 8 };
const hud = { x: 12, y: 2, w: 6, h: 6 };
const design = { width: 20, height: 20, pixels: Buffer.alloc(1200, 40) };
const live = { width: 20, height: 20, pixels: Buffer.alloc(1200, 40) };
for (let row = board.y; row < board.y + board.h; row++)
  live.pixels.fill(200, (row * 20 + board.x) * 3, (row * 20 + board.x + board.w) * 3);
const parts = { 'board-p1': board, 'board-p2': { x: 12, y: 10, w: 6, h: 8 }, next: hud };

/** The game-local inventory beside the root one, as Blobs has on open-games main. */
function gameInventory(root: string, entries: unknown[]): string {
  mkdirSync(join(root, 'games', 'blobs', 'docs'), { recursive: true });
  writeFileSync(join(root, 'games', 'blobs', 'docs', 'decisions.json'), JSON.stringify(entries));
  return root;
}

function score(root: string) {
  const { exceptions, errors } = parityExceptions(root, 'blobs', 'versus-play');
  const masked = exceptionRects(exceptions, 20, 20, parts, parts);
  return {
    errors,
    frame: scoreParityFrame(parts, parts, maskImage(design, masked.rects), maskImage(live, masked.rects)),
  };
}

describe('parity exceptions', () => {
  it('passes a difference only inside a part Kevin excepted', () => {
    const { errors, frame } = score(inventory([decision()]));
    expect(errors).toEqual([]);
    expect(frame.pass).toBe(true);
  });

  it('uses the root game inventory when an embedded game has the same slug', () => {
    const root = gameInventory(inventory([]), [decision({ answer: 'Not approved' })]);
    writeFileSync(join(root, 'gm.manifest.json'), '{}');
    writeFileSync(join(root, 'package.json'), '{}');
    writeFileSync(join(root, 'games', 'blobs', 'gm.manifest.json'), '{}');
    writeFileSync(join(root, 'docs', 'decisions.json'), JSON.stringify([decision()]));
    const report = parityExceptions(root, 'blobs', 'versus-play', true);
    expect(report.errors).toEqual([]);
    expect(report.exceptions).toHaveLength(1);
  });

  it('applies an exception recorded only in the root file when the game has its own inventory (#2194)', () => {
    const other = decision({ id: 'look-title', parity_exception: undefined });
    const { errors, frame } = score(gameInventory(inventory([decision()]), [other]));
    expect(errors).toEqual([]);
    expect(frame.pass).toBe(true);
    /* The game-local entry wins its id, so a stale root copy cannot except what the game has since withdrawn. */
    const withdrawn = gameInventory(inventory([decision()]), [decision({ parity_exception: undefined })]);
    expect(score(withdrawn).frame.pass).toBe(false);
  });

  it('names the file that records a refused exception', () => {
    const root = gameInventory(inventory([decision({ answer: 'Approve' })]), []);
    expect(score(root).errors[0]).toContain('refused in docs/blobs/decisions.json');
  });

  it('leaves the other approved screens of the game scored in full', () => {
    expect(parityExceptions(inventory([decision()]), 'blobs', 'title')).toEqual({ exceptions: [], errors: [] });
  });

  it('fails the same difference when nothing is excepted', () => {
    const { frame } = score(inventory([decision({ parity_exception: undefined })]));
    expect(frame.pass).toBe(false);
    expect(frame.parts['board-p1']?.pass).toBe(false);
  });

  it('refuses an exception whose quote is not in an answered decision, so an agent cannot except on its own say', () => {
    const unquoted = parityExceptions(inventory([decision({ answer: 'Approve' })]), 'blobs', 'versus-play');
    expect(unquoted.exceptions).toEqual([]);
    expect(unquoted.errors[0]).toMatch(/versus-design-keep-blobs refused/);
    const unanswered = parityExceptions(
      inventory([
        decision({
          status: 'open',
          answer: null,
          answered_at: null,
          options: [
            { label: 'A', media: 'a' },
            { label: 'B', media: 'b' },
          ],
        }),
      ]),
      'blobs',
      'versus-play',
    );
    expect(unanswered.exceptions).toEqual([]);
    expect(unanswered.errors).toHaveLength(1);
    const { frame } = score(inventory([decision({ answer: 'Approve' })]));
    expect(frame.pass).toBe(false);
  });

  it('still fails a moved part even when its pixels are excepted', () => {
    const root = inventory([decision()]);
    const { exceptions } = parityExceptions(root, 'blobs', 'versus-play');
    const moved = { ...parts, 'board-p1': { ...board, x: board.x + 3 } };
    const masked = exceptionRects(exceptions, 20, 20, parts, moved);
    const frame = scoreParityFrame(parts, moved, maskImage(design, masked.rects), maskImage(live, masked.rects));
    expect(frame.parts['board-p1']?.pass).toBe(false);
  });

  it('masks a region only at its own size and reports parts the design does not mark', () => {
    const region = { size: '20x20', x: 2, y: 2, w: 8, h: 8 };
    const root = inventory([
      decision({ parity_exception: { screen: 'versus-play', regions: [region], quote: QUOTE } }),
    ]);
    const { exceptions } = parityExceptions(root, 'blobs', 'versus-play');
    expect(exceptionRects(exceptions, 20, 20, {}, {}).rects).toEqual([{ x: 2, y: 2, w: 8, h: 8 }]);
    expect(exceptionRects(exceptions, 40, 20, {}, {}).rects).toEqual([]);
    /* An unmarked part masks neither side: blanking only the game would hide nothing it can match. */
    const unmarked = exceptionRects(
      [{ id: 'x', screen: 's', parts: ['faces'], quote: 'q' }],
      20,
      20,
      {},
      { faces: board },
    );
    expect(unmarked.errors[0]).toMatch(/"faces" the design does not mark/);
    expect(unmarked.rects).toEqual([]);
  });
});
