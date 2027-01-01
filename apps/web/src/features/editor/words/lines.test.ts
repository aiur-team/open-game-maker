import { expect, it } from 'vitest';

import type { EditorLine } from '@ogm/contracts/browser';

import { lineGroups, lineRows, narrowedName, slotsOf, speakersOf } from './lines';

/* Two kinds of game: people who talk, and a puzzle with hints that nobody says. */
const people: EditorLine[] = [
  { id: 'kit.1', text: 'Fresh bread, {name}!', speaker: 'Kit', shown: true, voiced: true },
  { id: 'kit.2', text: 'Come back soon.', speaker: 'Kit' },
  { id: 'ari.1', text: 'The bridge is out.', speaker: 'Ari' },
];
const hints: EditorLine[] = [
  { id: 'hint.1', text: 'Clear {count} rows.' },
  { id: 'over', text: 'Game over', shown: true },
];
const shape = (...args: Parameters<typeof lineGroups>) =>
  lineGroups(...args).map(({ title, rows }) => [title, ...rows.map(({ id }) => id)]);

it('lists what is on screen first and each line once', () => {
  expect(shape(lineRows(people, {}, {}), '')).toEqual([
    ['On screen', 'kit.1'],
    ['Kit', 'kit.2'],
    ['Ari', 'ari.1'],
  ]);
});

it('needs nobody who speaks', () => {
  const rows = lineRows(hints, {}, {});
  expect(speakersOf(rows)).toEqual([]);
  expect(shape(rows, '')).toEqual([
    ['On screen', 'over'],
    [undefined, 'hint.1'],
  ]);
});

it('narrows to one speaker, to a tapped thing and to words', () => {
  const rows = lineRows(people, {}, {});
  expect(shape(rows, '', { speaker: 'Kit' })).toEqual([['Kit', 'kit.1', 'kit.2']]);
  expect(shape(rows, '', { thing: 'npc:baker', name: 'Baker', ids: ['kit.2'] })).toEqual([['Kit', 'kit.2']]);
  expect(shape(rows, ' BRIDGE ')).toEqual([['Ari', 'ari.1']]);
  expect(shape(rows, 'dragon')).toEqual([]);
});

/* A sign says nothing itself, but its name has to be there to get back to all lines. */
it('lights the speaker of a tapped thing, or its own name', () => {
  expect(narrowedName(lineRows(people, {}, {}), { thing: 'npc:baker', name: 'Baker', ids: ['kit.1'] })).toBe('Kit');
  expect(narrowedName(lineRows(hints, {}, {}), { thing: 'sign', name: 'Sign', ids: ['hint.1'] })).toBe('Sign');
});

/* Nobody's words vanish silently. */
it('keeps a changed line that the game no longer has, at the end', () => {
  const rows = lineRows(people, { 'old.1': 'Nobody crosses.' }, {});
  expect(shape(rows, '').at(-1)).toEqual(['Not in the game now', 'old.1']);
  expect(rows.at(-1)).toMatchObject({ text: 'Nobody crosses.', changed: true });
  const [said] = lineRows([], { 'old.1': { text: 'Nobody crosses.', speaker: 'Ari' } }, {});
  expect(said).toMatchObject({ text: 'Nobody crosses.', speaker: 'Ari', gone: true });
  /* Before the game answers, nobody knows. */
  expect(lineRows(undefined, { 'old.1': 'Nobody crosses.' }, {})).toEqual([]);
});

it('compares with the version players have', () => {
  const [line] = lineRows(people, { 'kit.1': 'Warm rolls!' }, { 'kit.1': 'Rye bread!' });
  expect(line).toMatchObject({ text: 'Warm rolls!', before: 'Rye bread!', changed: true, silent: true });
  const [same] = lineRows(people, { 'kit.1': 'Rye bread!' }, { 'kit.1': 'Rye bread!' });
  /* Its recording says other words all the same. */
  expect(same).toMatchObject({ changed: false, silent: true });
});

/* What was left out is what has to be offered again. */
it('offers the places of the own text that the change left out', () => {
  const answer = [{ ...people[0]!, text: 'Warm rolls!', own: 'Fresh bread, {name}!' }];
  expect(slotsOf(lineRows(answer, { 'kit.1': 'Warm rolls!' }, {})[0]!)).toEqual(['{name}']);
});

it('has no way back to a text that the game did not tell', () => {
  const answer = [{ id: 'hint.1', text: 'Mine' }];
  expect(lineRows(answer, { 'hint.1': 'Mine' }, {})[0]).toMatchObject({ own: undefined, before: '' });
});
