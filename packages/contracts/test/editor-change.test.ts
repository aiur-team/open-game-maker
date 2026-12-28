import { describe, expect, it } from 'vitest';

import { ChatChange, isChatSetting, nextValue, type ChatStep } from '../src/editor-change.js';
import type { ControlDecl, Widget } from '../src/game-editor.js';

const speed: Widget = { kind: 'slider', min: 0, max: 5, step: 0.5 };
const next = (widget: Widget, now: unknown, step: Omit<ChatStep, 'control'>) =>
  nextValue(widget, now, { control: 'a.b', ...step });

describe('one wish has one reading', () => {
  it.each([
    ['a value and a factor', [{ control: 'a.b', to: 3, times: 2 }]],
    ['neither', [{ control: 'a.b' }]],
    [
      'the same setting twice',
      [
        { control: 'a.b', to: 1 },
        { control: 'a.b', to: 2 },
      ],
    ],
    ['a target the chat cannot change yet', [{ control: 'a.b', to: 1, who: { marks: [1] } }]],
    ['a sentence for an id', [{ control: 'set all to 0', to: 1 }]],
    ['nothing', []],
  ])('refuses %s', (_name, change) => expect(ChatChange.safeParse(change).success).toBe(false));
});

describe('a value stays one the setting may have', () => {
  it('goes to the nearest step', () => {
    expect(next(speed, 3, { times: 1.15 })).toBe(3.5);
    expect(next(speed, 3, { add: -0.7 })).toBe(2.5);
    expect(next({ kind: 'slider', min: 0.1, max: 1, step: 0.1 }, 0.2, { add: 0.1 })).toBe(0.3);
  });

  // "A bit faster" that rounds back to the same number would look as if the chat did nothing.
  it('moves by one step at least, also from nothing', () => {
    expect(next(speed, 3, { times: 1.05 })).toBe(3.5);
    expect(next(speed, 0, { times: 1.15 })).toBe(0.5);
    expect(next({ kind: 'count', min: 1, max: 9, semantics: 'param' }, 2, { times: 1.15 })).toBe(3);
    expect(next({ kind: 'slider', min: 0, max: 1 }, 0, { times: 2 })).toBe(0.01);
  });

  it('adds exactly what was said where there are no steps', () => {
    expect(next({ kind: 'slider', min: 0, max: 100_000 }, 10_000, { add: 1 })).toBe(10_001);
    expect(next({ kind: 'slider', min: 0, max: 5000 }, 1234, { add: 1 })).toBe(1235);
    expect(next({ kind: 'slider', min: 0, max: 1 }, 0.1, { add: 0.2 })).toBe(0.3);
  });

  // 1.15 times -10 dB is quieter, and 1.15 times a gravity of -10 is stronger.
  it('does not guess what more means below zero', () => {
    const volume: Widget = { kind: 'slider', min: -40, max: 0, step: 1 };
    expect(next(volume, -10, { times: 1.15 })).toBeUndefined();
    expect(next(volume, -10, { add: 3 })).toBe(-7);
  });

  it('never leaves the range', () => {
    expect(next(speed, 3, { to: 900 })).toBe(5);
    expect(next(speed, 3, { times: 0.1 })).toBe(0.5);
    expect(next(speed, 5, { times: 1.2 })).toBe(5);
    expect(next({ kind: 'slider', min: 0, max: 10, step: 3 }, 9, { add: 5 })).toBe(9);
    expect(next({ kind: 'slider', min: 0, max: 5000 }, 10, { to: 1234.5 })).toBe(1234.5);
  });

  it('takes only what a switch, a list or a colour has', () => {
    const rain: Widget = { kind: 'choice', options: [{ value: 'heavy rain', label: 'Heavy' }] };
    expect(next(rain, 'sun', { to: 'heavy rain' })).toBe('heavy rain');
    expect(next(rain, 'sun', { to: 'snow' })).toBeUndefined();
    expect(next({ kind: 'toggle' }, false, { to: 'true' })).toBeUndefined();
    expect(next({ kind: 'toggle' }, false, { times: 2 })).toBeUndefined();
    expect(next({ kind: 'color' }, '#000000', { to: 'url(//x)' })).toBeUndefined();
    expect(next({ kind: 'color', palette: ['#FF0000'] }, '#000000', { to: '#ff0000' })).toBe('#FF0000');
    expect(next({ kind: 'color', palette: ['#FF0000'] }, '#000000', { to: '#00ff00' })).toBeUndefined();
    expect(next({ kind: 'text', maxLength: 9 }, '', { to: 'Hi' })).toBeUndefined();
  });
});

it('leaves out what a person places, and settings of single things', () => {
  const control = (scope: unknown, widget: Widget) => ({ scope, widget }) as ControlDecl;
  expect(isChatSetting(control('global', speed))).toBe(true);
  expect(isChatSetting(control('prefab', speed))).toBe(false);
  expect(isChatSetting(control('global', { kind: 'count', min: 0, max: 9, semantics: 'instances' }))).toBe(false);
  expect(isChatSetting(control('global', { kind: 'text', maxLength: 9 }))).toBe(false);
});
