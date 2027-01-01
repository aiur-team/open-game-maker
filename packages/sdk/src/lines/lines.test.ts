import { expect, it } from 'vitest';

import { editorLineSchema } from '@ogm/contracts/game';

import { createLines } from './index.js';

const people = () =>
  createLines([
    { id: 'kit.1', text: 'Fresh bread, {name}!', speaker: 'Kit', voiced: true },
    { id: 'kit.2', text: 'Come back soon.', speaker: 'Kit' },
  ]);
/* A puzzle game has nobody who speaks. */
const hints = () =>
  createLines([
    { id: 'hint.1', text: 'Clear {count} rows.' },
    { id: 'hint.2', text: 'Well done.' },
  ]);

it('says a changed line from the next moment on, and the own one after a reset', () => {
  const lines = people();
  expect(lines.say('kit.1', { name: 'Kim' })).toBe('Fresh bread, Kim!');
  lines.change({ 'kit.1': 'Warm rolls, {name}!' });
  expect(lines.say('kit.1', { name: 'Kim' })).toBe('Warm rolls, Kim!');
  expect(lines.isChanged('kit.1')).toBe(true);
  lines.change({ 'kit.1': { text: 'Rye, {name}!', speaker: 'Kit' } });
  expect(lines.say('kit.1', { name: 'Kim' })).toBe('Rye, Kim!');
  lines.change({});
  expect(lines.say('kit.1', { name: 'Kim' })).toBe('Fresh bread, Kim!');
  expect(lines.isChanged('kit.1')).toBe(false);
});

/* A word in braces that the game does not know is somebody's text. */
it('leaves what it has no value for', () => {
  const lines = hints();
  lines.change({ 'hint.1': '{count} {toString} {x}' });
  expect(lines.say('hint.1', { count: 3 })).toBe('3 {toString} {x}');
});

it('tells the editor what is on screen first, and the own text of a changed line', () => {
  const lines = people();
  lines.change({ 'kit.1': 'Warm rolls!' });
  const answer = lines.list(undefined, ['kit.2']);
  expect(answer).toEqual([
    { id: 'kit.2', text: 'Come back soon.', speaker: 'Kit', shown: true },
    { id: 'kit.1', text: 'Warm rolls!', own: 'Fresh bread, {name}!', speaker: 'Kit', voiced: true },
  ]);
  for (const line of [...answer, ...hints().list()]) expect(editorLineSchema.parse(line)).toEqual(line);
  expect(lines.list(['kit.2']).map(({ id }) => id)).toEqual(['kit.2']);
});

it('plays on with a design that holds something else', () => {
  const lines = hints();
  for (const value of [undefined, null, 7, 'x', { 'hint.1': 7 }]) lines.change(value);
  expect(lines.say('hint.1', { count: 3 })).toBe('Clear 3 rows.');
  expect(lines.say('gone')).toBe('');
});

it('refuses two lines with one id', () => {
  expect(() =>
    createLines([
      { id: 'a', text: 'x' },
      { id: 'a', text: 'y' },
    ]),
  ).toThrow('one id');
});
