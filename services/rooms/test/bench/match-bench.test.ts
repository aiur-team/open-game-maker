import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { type BenchPage, createMatchBench, differences } from './match-bench.js';

vi.mock('../../../../packages/iframe-bridge/dist/index.js', () => import('./game-wire.js'));

/* Whole matches with the real room, the app's real room client and the real game SDK, on a clock of their own (#4008). */
let bench: ReturnType<typeof createMatchBench>;
beforeEach(() => void (bench = createMatchBench()));
afterEach(() => bench.dispose());

/** Each player presses his button in a rhythm of his own. */
async function enter(...names: string[]): Promise<BenchPage[]> {
  const pages: BenchPage[] = [];
  for (const [at, name] of names.entries()) {
    const page = await bench.open(name);
    page.press((now) => now % (700 + 200 * at) < 90);
    pages.push(page);
  }
  return pages;
}

/** From here on every page plays on, and the same match as the first one. */
async function expectOneMatch(...pages: BenchPage[]) {
  const from = Math.max(...pages.map((page) => page.tick));
  await bench.run(3_000);
  for (const page of pages) expect(page.tick).toBeGreaterThan(from + 100);
  for (const page of pages.slice(1)) expect(differences(pages[0]!, page, from + 60)).toEqual([]);
}

it('plays one match on every page, also after a pause', async () => {
  const [host, guest] = (await enter('host', 'guest')) as [BenchPage, BenchPage];
  await bench.start();
  guest.hide();
  await bench.run(3_000);
  expect(bench.room.state.matchPausedBy).toBe('guest');
  guest.show();
  await bench.until('the match goes on', () => bench.room.state.matchPausedBy === '', 5_000);
  await expectOneMatch(host, guest);
  expect(differences(host, guest)).toEqual([]);
});
