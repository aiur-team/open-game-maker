import { describe, expect, it } from 'vitest';

import { actionFrameSchema, controlSetSchema, rigInputMappingSchema, viewIdSchema } from '../src/input.js';
import { loadJson } from './helpers.js';
import { emittedValidator } from './json-schema.js';

const inputJson = emittedValidator('input.v1');
const frame = () => loadJson<Record<string, unknown>>('fixtures/input.v1.json');

describe('input contract', () => {
  it('accepts the golden frame with a stick, a button and an axis', () => {
    expect(actionFrameSchema.parse(frame()).actions).toEqual({ move: { x: 0.3, y: -1 }, jump: true, throttle: 0.5 });
    expect(inputJson(frame())).toBe(true);
  });

  it('rejects a ninth player (rooms cap at 8)', () => {
    const doc = { ...frame(), playerIndex: 8 };
    expect(actionFrameSchema.safeParse(doc).error?.issues[0]?.path).toEqual(['playerIndex']);
    expect(inputJson(doc)).toBe(false);
  });

  it('validates browser pad identity, bindings, and optional sample time on gamepad frames', () => {
    const browserGamepad = { deviceIndex: 3, bindings: { jump: 'a' } };
    const doc = { ...frame(), source: 'gamepad', browserGamepad };
    expect(actionFrameSchema.parse(doc).browserGamepad).toEqual(browserGamepad);
    expect(inputJson(doc)).toBe(true);

    const timed = { ...doc, browserGamepad: { ...browserGamepad, sampledAt: 1_797_120_000_000.25 } };
    expect(actionFrameSchema.parse(timed).browserGamepad).toEqual(timed.browserGamepad);
    expect(inputJson(timed)).toBe(true);

    const invalid = { ...doc, browserGamepad: { ...browserGamepad, deviceIndex: -1 } };
    expect(actionFrameSchema.safeParse(invalid).success).toBe(false);
    expect(inputJson(invalid)).toBe(false);
  });

  it('rejects more than 32 actions in one frame', () => {
    const actions = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`a${i}`, true]));
    expect(actionFrameSchema.safeParse({ ...frame(), actions }).success).toBe(false);
    delete actions.a32;
    expect(actionFrameSchema.safeParse({ ...frame(), actions }).success).toBe(true);
  });

  it('validates optional pointer button mappings', () => {
    const mapping = { keyboard: {}, touch: 'stick', gamepad: {}, pointerLock: false };
    expect(rigInputMappingSchema.safeParse({ ...mapping, pointer: { buttons: { '0': 'attack' } } }).success).toBe(true);
    expect(rigInputMappingSchema.safeParse({ ...mapping, pointer: { buttons: { '0': 1 } } }).success).toBe(false);
    expect(rigInputMappingSchema.safeParse(mapping).success).toBe(true);
  });

  it('accepts positional gamepad bindings and rejects legacy labels at the action path', () => {
    const mapping = { keyboard: {}, touch: 'stick', gamepad: { jump: 'south', move: 'dpad' }, pointerLock: false };
    expect(rigInputMappingSchema.parse(mapping).gamepad).toEqual(mapping.gamepad);

    const legacy = rigInputMappingSchema.safeParse({ ...mapping, gamepad: { jump: 'a' } });
    expect(legacy.error?.issues[0]?.path).toEqual(['gamepad', 'jump']);
  });

  it('rejects unknown sources and views', () => {
    expect(actionFrameSchema.safeParse({ ...frame(), source: 'voice' }).success).toBe(false);
    expect(viewIdSchema.options).toEqual(['iso', 'topdown', 'side', 'follow', 'fps', 'orbit', 'fixed']);
  });
});

it('counts only the slotted buttons of a sided tap set as its diamond (#4927)', () => {
  const button = (action: string, place: object) => ({
    action,
    icon: action,
    label: action,
    behavior: 'tap',
    ...place,
  });
  const set = (slotted: object[]) => ({
    layout: 'tap',
    buttonLayout: 'diamond',
    buttons: [button('left', { side: 'left' }), button('right', { side: 'left' }), ...slotted],
  });
  const three = [
    button('back', { slot: 'top' }),
    button('confirm', { slot: 'right' }),
    button('map', { slot: 'left' }),
  ];
  expect(controlSetSchema.safeParse(set(three)).success).toBe(true);
  const twice = [button('back', { slot: 'top' }), button('confirm', { slot: 'top' })];
  expect(controlSetSchema.safeParse(set(twice)).error?.issues[0]?.message).toBe('Each diamond slot holds one button');
});
