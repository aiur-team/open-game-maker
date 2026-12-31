import { describe, expect, it } from 'vitest';

import { widgetSchema } from '../src/game-editor.js';
import { setLook, type Looks } from '../src/looks.js';

const kinds = [
  { id: 'scout', group: 'enemy' },
  { id: 'brute', group: 'enemy' },
  { id: 'hero', group: 'player' },
] as const;
const [BLUE, RED] = ['#2f6bff', '#d03030'];

describe('setLook', () => {
  it('gives a whole group one colour, so "all enemies" leaves none in its old one', () => {
    const before: Looks = { 'kind:scout': { tint: RED }, 'kind:hero': { tint: RED } };
    const next = setLook(before, { group: 'enemy' }, { tint: BLUE }, kinds);
    expect(next).toEqual({ 'group:enemy': { tint: BLUE }, 'kind:hero': { tint: RED } });
    /* The value before is what Undo puts back. */
    expect(before).toEqual({ 'kind:scout': { tint: RED }, 'kind:hero': { tint: RED } });
  });

  it('sets one kind beside its group, and takes a colour off', () => {
    const blue: Looks = { 'group:enemy': { tint: BLUE } };
    const one = setLook(blue, { kind: 'brute' }, { tint: RED }, kinds);
    expect(one).toEqual({ ...blue, 'kind:brute': { tint: RED } });
    expect(setLook(one, { kind: 'brute' }, { tint: null }, kinds)).toEqual(blue);
    expect(setLook(one, { group: 'enemy' }, { tint: null }, kinds)).toEqual({});
  });
});

describe('looks widget', () => {
  it('needs different kinds: a saved colour names its kind by id', () => {
    const scout = { id: 'scout', label: 'Scout', group: 'enemy' };
    expect(widgetSchema.safeParse({ kind: 'looks', kinds: [scout] }).success).toBe(true);
    expect(widgetSchema.safeParse({ kind: 'looks', kinds: [scout, scout] }).success).toBe(false);
    expect(widgetSchema.safeParse({ kind: 'looks', kinds: [{ ...scout, group: 'boss' }] }).success).toBe(false);
  });
});
