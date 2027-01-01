import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { playAreaResult } from '../src/play-area-report.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

const report = (controlSpots: object[]) => [JSON.stringify({ playArea: [], distortions: [], controlSpots })];
const spot = { viewport: '390x844', problem: 'rotate in gameplay and back in menu share a spot (100%)' };

it('fails measured shared control places unless the game has a named exception (#4927)', () => {
  const root = mkdtempSync(join(tmpdir(), 'gm-spots-'));
  roots.push(root);
  const game = join(root, 'games', 'held');
  mkdirSync(join(root, '.git'));
  mkdirSync(game, { recursive: true });
  expect(playAreaResult(0, report([spot]), [], game)).toEqual({
    ok: false,
    output: ['control places: rotate in gameplay and back in menu share a spot (100%) at 390x844: fail'],
  });
  const exception = { game: 'held', check: 'controls.shared-places', reason: 'game on hold, ticket 7' };
  writeFileSync(join(root, 'gm-check-exceptions.json'), JSON.stringify({ exceptions: [exception] }));
  expect(playAreaResult(0, report([spot]), [], game)).toEqual({
    ok: true,
    output: [
      'control places: rotate in gameplay and back in menu share a spot (100%) at 390x844: known (game on hold, ticket 7)',
    ],
  });
  expect(playAreaResult(0, report([]), [], game).ok).toBe(true);
});
