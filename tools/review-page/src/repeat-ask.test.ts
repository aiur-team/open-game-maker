import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { isRepeatAsk, REPEAT_ASK_TAG, relayNote, relayWords, rememberAsk } from './repeat-ask.js';

// og #1910: Kevin asked for Cave Rock walls at Cut Stone's height and thickness round after round, and each worker
// patched only the set named. A repeat must reach the worker tagged so it writes a check across every set.
const first = 'make the cave rock walls the same height and thickness as cut stone';
const repeat = 'cave rock walls are thinner than cut stone, match its wall height and thickness';
const kevin =
  'ive asked for these walls to use the same height and thickness as cut stone like 10 times and the agent is still struggling';

it('tags a note that restates an earlier ask on the same ticket', () => {
  expect(isRepeatAsk(repeat, [first])).toBe(true);
  expect(isRepeatAsk(repeat, [])).toBe(false);
});

it('tags a note in which the creator says he already asked', () => {
  expect(isRepeatAsk(kevin, [])).toBe(true);
  expect(isRepeatAsk('i already said the torches should flicker', [])).toBe(true);
});

it('leaves a different ask on the same ticket untagged', () => {
  expect(isRepeatAsk('stairs always inside cave. i dont like the jagged rocks', [first])).toBe(false);
  expect(isRepeatAsk('cut stone', [first])).toBe(false);
  // Same subject, new request: sharing the family's name is not a repeat.
  expect(isRepeatAsk('cave rock walls need moss', [first])).toBe(false);
  // Ordinary words that only look like repeats.
  expect(isRepeatAsk('add a play again button', [])).toBe(false);
  expect(isRepeatAsk('make the boss 2 times bigger', [])).toBe(false);
  expect(isRepeatAsk('', [first])).toBe(false);
});

it('relays a repeated ask on one ticket with the tag, and not on another ticket', () => {
  const state = mkdtempSync(join(tmpdir(), 'repeat-ask-'));
  try {
    const pick = { repo: 'games', ticket: 1910, label: 'Needs changes', note: first };
    expect(relayWords(state, pick)).toBe(`Needs changes. ${first}`);
    rememberAsk(state, pick);
    expect(relayWords(state, { ...pick, note: repeat })).toBe(`${REPEAT_ASK_TAG} Needs changes. ${repeat}`);
    expect(relayWords(state, { ...pick, ticket: 1911, note: repeat })).toBe(`Needs changes. ${repeat}`);
    expect(relayWords(state, { ...pick, source: 'other', note: repeat })).toBe(`Needs changes. ${repeat}`);
    // Per-cell matrix notes count as the ask too.
    expect(relayWords(state, { repo: 'games', ticket: 1910, label: 'Dislike', notes: { walls: repeat } })).toBe(
      `${REPEAT_ASK_TAG} Dislike`,
    );
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});

it('relays untagged rather than failing when the asks ledger is corrupt', () => {
  const state = mkdtempSync(join(tmpdir(), 'repeat-ask-'));
  try {
    writeFileSync(join(state, 'asks.json'), '{not json');
    const pick = { repo: 'games', ticket: 1910, label: 'Needs changes', note: first };
    expect(relayWords(state, pick)).toBe(`Needs changes. ${first}`);
    expect(() => rememberAsk(state, pick)).not.toThrow();
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});

it('posts the relay comment before remembering, so only a delivered ask can make a later one a repeat', () => {
  const state = mkdtempSync(join(tmpdir(), 'repeat-ask-'));
  try {
    const pick = { key: 'walls-2', repo: 'games', ticket: 1910, label: 'Needs changes', note: first };
    expect(() =>
      relayNote(state, pick, () => {
        throw new Error('offline');
      }),
    ).toThrow('offline');
    const posted: string[] = [];
    relayNote(state, pick, (text) => posted.push(text));
    relayNote(state, { ...pick, note: repeat }, (text) => posted.push(text));
    expect(posted).toEqual([
      `Review-page pick, walls-2: Needs changes. ${first}`,
      `Review-page pick, walls-2: ${REPEAT_ASK_TAG} Needs changes. ${repeat}`,
    ]);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});
