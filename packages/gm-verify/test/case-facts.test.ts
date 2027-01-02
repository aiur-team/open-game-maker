import type { Page } from 'playwright';
import { expect, it } from 'vitest';
import { CaseFacts, inWords, noteAnswer } from '../app-capture/case-facts';

const pageWith = (...rates: (number | undefined | 'hangs')[]) =>
  ({
    frames: () =>
      rates.map((rate) => ({
        evaluate: () => (rate === 'hangs' ? new Promise(() => undefined) : Promise.resolve(rate)),
      })),
  }) as unknown as Page;

it('tells what a part waited for: frames, last answer, last control, rounds, load and picture', async () => {
  const facts = new CaseFacts();
  for (const doing of ['starting the game', 'trying "left" in play', 'trying "softDrop" in play']) facts.note(doing);
  for (const doing of ['starting the next round', 'trying "softDrop" in play', 'watching play without a press'])
    facts.note(doing);
  /* The app's page draws smoothly, a hidden frame never, and the game slowly. */
  const page = pageWith(60, 0, 3.14);
  noteAnswer(page, { tick: 812, state: { piece: 'L' } });
  const late = await facts.late(page, 'mouse-late.png');
  expect(late).toEqual({
    framesPerSecond: 3.1,
    lastAnswer: { secondsAgo: 0, tick: 812, state: '{"piece":"L"}' },
    lastControl: { name: 'softDrop', tries: 2 },
    rounds: 2,
    load: expect.any(Number),
    picture: 'mouse-late.png',
  });
  expect(inWords(late)).toBe(
    '3.1 frames a second, last answer 0 s before, at tick 812, last control "softDrop", tried 2 times, 2 rounds begun',
  );
});

it('says that a game hangs when its frame does not answer', async () => {
  const late = await new CaseFacts().late(pageWith(60, 'hangs'));
  expect(inWords(late)).toBe('the page did not answer, the game gave no state, no control tried, 0 rounds begun');
});
