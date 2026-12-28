import { expect, it } from 'vitest';

import { isFitShortCode, readRoomCode, readShortCode, SHORT_CODE_ALPHABET } from '../src/index.js';

it.each([
  ['12bc34', '12bc34'],
  ['12BC34', '12bc34'],
  [' 12b c34 ', '12bc34'],
  ['12b-c34', '12bc34'],
  ['12b–c34', '12bc34'],
  ['O2bc3o', '02bc30'],
  ['l2bcI4', '12bc14'],
  ['i2bcL4', '12bc14'],
])('reads %j as the code %s', (typed, code) => {
  expect(readShortCode(typed)).toBe(code);
  expect(readRoomCode(typed)).toBe(code);
});

it.each(['', '12bc3', '12bc345', '12ac34', '12bu34', '12bc3!', '/join/12bc34', 'aB0_-cDeFgHiJkLmNoPqRg'])(
  'takes %j for no code',
  (typed) => {
    expect(readShortCode(typed)).toBeUndefined();
    expect(readRoomCode(typed)).toBeUndefined();
  },
);

it('still reads the four digits of a room that was shared before', () => {
  expect(readRoomCode(' 01 23 ')).toBe('0123');
  expect(readShortCode('0123')).toBeUndefined();
});

it('leaves out characters that look alike, and vowels', () => {
  for (const character of 'aeioul') expect(SHORT_CODE_ALPHABET).not.toContain(character);
  expect(new Set(SHORT_CODE_ALPHABET).size).toBe(30);
});

it.each([
  ['12bc34', true],
  ['b12c34', true],
  ['123456', false],
  ['bcdfgh', false],
  // Digits read as vowels here.
  ['b4d123', false],
  ['12b0dd', false],
  ['123bcd', false],
])('hands out %s: %s', (code, fit) => {
  expect(isFitShortCode(code)).toBe(fit);
});
