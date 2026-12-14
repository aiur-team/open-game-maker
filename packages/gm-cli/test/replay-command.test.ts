import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, expect, it, vi } from 'vitest';

import { gm, tempDir } from './helpers.js';

const state = vi.hoisted(() => ({ replayed: [] as unknown[] }));
vi.mock('@ogm/gm-verify', () => ({
  pageExceededMemory: async () => false,
  replaySessionBuild: async (...args: unknown[]) => {
    state.replayed.push(args);
    return { matched: 2, checked: 2 };
  },
}));

beforeEach(() => {
  state.replayed.length = 0;
});

it('gm replay validates the record, selects the build, and reports matched keyframes', async () => {
  const root = tempDir('gm-replay-');
  mkdirSync(join(root, 'recording/dist'), { recursive: true });
  writeFileSync(join(root, 'recording/dist/index.html'), '<canvas></canvas>');
  writeFileSync(
    join(root, 'recording/run.json'),
    JSON.stringify({
      version: 1,
      meta: {
        game: 'demo',
        buildId: 'build-1',
        seed: 4,
        mode: 'play',
        device: { w: 390, h: 844, dpr: 2 },
        replayable: true,
      },
      inputs: [],
      keyframes: [{ tick: 0, state: {}, fingerprint: '0'.repeat(64) }],
      events: [],
    }),
  );
  const result = await gm(['replay', 'recording/run.json'], { cwd: root });
  expect(result.code).toBe(0);
  expect(result.out.join('\n')).toContain('matched 2 state keyframes');
  expect(state.replayed[0]).toMatchObject([{ meta: { game: 'demo' } }, { dist: join(root, 'recording/dist') }]);
});

it('gm replay refuses malformed or missing replay files', async () => {
  const root = tempDir('gm-replay-invalid-');
  writeFileSync(join(root, 'invalid.json'), '{');
  expect((await gm(['replay', 'missing.json'], { cwd: root })).code).not.toBe(0);
  expect((await gm(['replay', 'invalid.json'], { cwd: root })).code).not.toBe(0);
  expect((await gm(['replay'], { cwd: root })).code).not.toBe(0);
});
