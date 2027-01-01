import { expect, it } from 'vitest';

import { validateValue } from '@ogm/contracts/editor-value';

import { cleanLine, oneLine, textOf, tokensOf, withLine } from '../src/lines.js';

const decl = { widget: { kind: 'lines' as const, maxLength: 20 }, default: {} };

/* The whole object is written each time: a change that forgets the others would undo them. */
it('keeps the other changed lines', () => {
  const first = withLine({}, 'hint.1', 'Look up.');
  expect(withLine(first, 'hint.2', 'Look down.')).toEqual({ 'hint.1': 'Look up.', 'hint.2': 'Look down.' });
  expect(first).toEqual({ 'hint.1': 'Look up.' });
});

/* An empty box looks like a fault in the game. */
it('gives a line back to the game when it is emptied or says what the game says', () => {
  const changed = { 'hint.1': 'Look up.', 'hint.2': 'Look down.' };
  expect(withLine(changed, 'hint.1', '')).toEqual({ 'hint.2': 'Look down.' });
  expect(withLine(changed, 'hint.1', 'Try the top row.', 'Try the top row.')).toEqual({ 'hint.2': 'Look down.' });
});

/* A line that was left as it was is no change, also when it was saved without its speaker. */
it('keeps who says it, and an unchanged line as it was saved', () => {
  const first = withLine({}, 'kit.1', 'Hi.', undefined, 'Kit');
  expect(first).toEqual({ 'kit.1': { text: 'Hi.', speaker: 'Kit' } });
  expect(textOf(first['kit.1'])).toBe('Hi.');
  const old = { 'kit.1': 'Hi.' };
  expect(withLine(old, 'kit.1', 'Hi.', undefined, 'Kit')).toBe(old);
});

it('puts pasted text on one line', () => {
  expect(oneLine('Two \r\n\r\n rows', 20)).toBe('Two rows');
  expect(oneLine('a\u2028b', 20)).toBe('a b');
  /* A space at the end is a word that is about to come. */
  expect(oneLine('Look ', 20)).toBe('Look ');
});

it('cuts at the limit, never through a character', () => {
  expect(oneLine('123456', 4)).toBe('1234');
  expect(oneLine('123\u{1F600}', 4)).toBe('123');
});

/* What the editor keeps and what the API takes are one rule. */
it.each(['  Look up. ', 'a\nb', 'x'.repeat(50), `${'x'.repeat(19)} y`, '\n\n'])(
  'keeps only what is valid: %j',
  (text) => {
    const kept = withLine({}, 'l', cleanLine(text, 20));
    expect(validateValue(decl, kept)).toEqual({ ok: true });
  },
);

/* Who said it is kept for when the build no longer has the line. A value without it is as valid. */
it.each([
  [{ text: 'Look up.', speaker: 'Kit' }, undefined],
  [{ text: 'Look up.' }, undefined],
  [{ text: ' Look', speaker: 'Kit' }, 'range'],
  [{ text: 'Look', speaker: '' }, 'range'],
  [{ text: 'Look', speaker: 'x'.repeat(81) }, 'range'],
  [{ speaker: 'Kit' }, 'type'],
  [{ text: 'Look', speaker: 3 }, 'type'],
  [{ text: 'Look', id: 'b' }, 'type'],
])('takes a line with who says it: %j', (line, reason) => {
  expect(validateValue(decl, { l: line })).toEqual(reason ? { ok: false, reason } : { ok: true });
});

it('finds each place the game fills in once', () => {
  expect(tokensOf('{name}, take {count} to {name}. { } {}')).toEqual(['{name}', '{count}']);
  expect(tokensOf('Nothing here')).toEqual([]);
});
