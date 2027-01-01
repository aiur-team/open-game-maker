import { describe, expect, it } from 'vitest';

import type { ControlDecl, Patch } from '@ogm/contracts';

import { InvalidPatchError, apply } from '../src/apply.js';
import { PatchTooLargeError, validateCommands, validatePatches, validateValue } from '../src/validate.js';
import { baseDoc, ids } from './helpers.js';

const slider: ControlDecl = {
  id: 'world.gravity',
  label: 'Gravity',
  scope: 'global',
  path: '/gravity',
  widget: { kind: 'slider', min: 0, max: 10, step: 0.5 },
  default: 9.8,
};

const toggle: ControlDecl = {
  id: 'door.locked',
  label: 'Locked',
  scope: 'instance',
  path: '/locked',
  widget: { kind: 'toggle' },
  default: false,
};

describe('validateValue of several numbers, options or rows', () => {
  const decl = (widget: ControlDecl['widget'], value: unknown = undefined) => ({ widget, default: value });
  const answer = (widget: ControlDecl['widget'], value: unknown, own?: unknown) => {
    const result = validateValue(decl(widget, own), value);
    return result.ok ? 'ok' : result.reason;
  };

  /* A game loops from low to high; a reversed range would never end or never start. */
  it('takes a range only with its low end first', () => {
    const range = { kind: 'range', min: 1, max: 9, step: 1 } as const;
    expect([[2, 5], [5, 5], [5, 2], [0, 5], [2, 5.5], [2], ['2', 5]].map((value) => answer(range, value))).toEqual([
      'ok',
      'ok',
      'range',
      'range',
      'range',
      'type',
      'type',
    ]);
  });

  /* A removed option must not survive in a save. */
  it('takes only known choices, each once', () => {
    const choices = { kind: 'choices', options: ['a', 'b'].map((value) => ({ value, label: value })) } as const;
    const widget = { ...choices, options: [...choices.options] };
    expect([[], ['b', 'a'], ['a', 'c'], ['a', 'a'], 'a'].map((value) => answer(widget, value))).toEqual([
      'ok',
      'ok',
      'option',
      'duplicate',
      'type',
    ]);
  });

  it('takes a curve that keeps its direction, with equal neighbours', () => {
    const curve = { kind: 'curve', min: 2, max: 60, step: 1, shape: 'falling', length: 3 } as const;
    expect(
      [[48, 38, 40], [48, 14, 14], [48, 38], [48, 38, 1], [], [48, null, 3]].map((value) => answer(curve, value)),
    ).toEqual(['range', 'ok', 'range', 'range', 'type', 'type']);
    expect(answer({ ...curve, shape: 'rising' }, [3, 3, 9])).toBe('ok');
    /* A length control is another value, so any number of values may be right here. */
    expect(answer({ ...curve, length: { control: 'rules.levels' } }, [48])).toBe('ok');
  });

  const rivals = {
    kind: 'table',
    rowLabel: 'label',
    columns: [
      { key: 'thinkTicks', label: 'Thinks', widget: { kind: 'slider', min: 5, max: 60, step: 1 }, share: true },
    ],
  } as ControlDecl['widget'];
  const rows = [
    { label: 'Easy', thinkTicks: 40, weights: [1, 2] },
    { label: 'Hard', thinkTicks: 8, weights: [4, 9] },
  ];

  it('takes a table with the rows the game has, and a key that is no column', () => {
    const [easy, hard] = rows;
    expect(answer(rivals, [{ ...easy, thinkTicks: 30 }, hard], rows)).toBe('ok');
    /* The game reads rows by level. */
    expect(answer(rivals, [...rows, hard], rows)).toBe('range');
    expect(answer(rivals, [{ ...easy, thinkTicks: 4 }, hard], rows)).toBe('range');
    expect(answer(rivals, [{ label: 'Easy' }, hard], rows)).toBe('type');
    expect(answer(rivals, [{ thinkTicks: 9 }, hard], rows)).toBe('type');
  });

  it('refuses weights that are all 0', () => {
    const slider = { kind: 'slider', min: 0, max: 9 } as const;
    const column = { key: 'weight', label: 'Weight', widget: slider, share: true } as const;
    const loot = { kind: 'table', rowLabel: 'label', columns: [column] } as ControlDecl['widget'];
    const loots = (...weights: number[]) => weights.map((weight) => ({ label: 'Coin', weight }));
    expect([answer(loot, loots(0, 1)), answer(loot, loots(0, 0))]).toEqual(['ok', 'range']);
  });

  it("takes the light of a game's scenes, up to what one message to the game holds", () => {
    const light = (length: number) => ({ version: 1, note: 'x'.repeat(length) });
    const of = (count: number, length: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, index) => [`scene-${index}`, light(length)]));
    const widget = { kind: 'hd2d' } as const;
    expect(answer(widget, {})).toBe('ok');
    expect(answer(widget, { forest: light(6000) })).toBe('ok');
    expect(answer(widget, of(40, 2000))).toBe('ok');
    expect(answer(widget, of(41, 10))).toBe('range');
    expect(answer(widget, of(1, 16 * 1024))).toBe('range');
    expect(answer(widget, of(10, 12_000))).toBe('range');
    expect(answer(widget, { ['x'.repeat(65)]: light(1) })).toBe('range');
    expect(answer(widget, { forest: 'red' })).toBe('type');
    expect(answer(widget, [light(1)])).toBe('type');
  });

  it('takes changed lines that fit on one line', () => {
    const lines = { kind: 'lines', maxLength: 12 } as const;
    expect(answer(lines, { 'town.baker.1': 'Warm rolls!' })).toBe('ok');
    /* Who said it, for when the build no longer has the line. */
    expect(answer(lines, { 'town.baker.1': { text: 'Warm rolls!', speaker: 'Baker' } })).toBe('ok');
    expect(answer(lines, { 'town.baker.1': { text: 'Warm rolls!' } })).toBe('ok');
    expect(answer(lines, { 'town.baker.1': { text: ' Warm', speaker: 'Baker' } })).toBe('range');
    for (const speaker of ['', 'x'.repeat(81)])
      expect(answer(lines, { 'town.baker.1': { text: 'Warm', speaker } })).toBe('range');
    expect(answer(lines, { 'town.baker.1': { speaker: 'Baker' } })).toBe('type');
    expect(answer(lines, { 'town.baker.1': { text: 'Warm', speaker: 3 } })).toBe('type');
    expect(answer(lines, { 'town.baker.1': { text: 'Warm', id: 'b' } })).toBe('type');
    for (const text of ['', ' Warm', 'Warm\nrolls', 'Warm rolls for all'])
      expect(answer(lines, { 'town.baker.1': text })).toBe('range');
    expect(answer(lines, { ['x'.repeat(121)]: 'Hi' })).toBe('range');
    expect(answer(lines, ['Hi'])).toBe('type');
  });
});

describe('validateValue', () => {
  it('requires an asset ID and an animation clip for an asset slot', () => {
    const animation: ControlDecl = { ...toggle, widget: { kind: 'asset', assetKind: 'animation' } };
    const music: ControlDecl = { ...toggle, widget: { kind: 'asset', assetKind: 'music' } };
    expect(validateValue(animation, { id: 't3:game/attack', clip: 'Slash' })).toEqual({ ok: true });
    expect(validateValue(animation, { id: 't3:game/attack' })).toEqual({ ok: false, reason: 'type' });
    expect(validateValue(music, { id: 't3:game/music', clip: 'Slash' })).toEqual({ ok: false, reason: 'type' });
    expect(validateValue(music, { id: '../music' })).toEqual({ ok: false, reason: 'type' });
    expect(validateValue(music, { id: 't3:game/music' })).toEqual({ ok: true });
  });
  it('takes only colours for known groups and well-formed kinds', () => {
    const looks: ControlDecl = {
      ...toggle,
      widget: { kind: 'looks', kinds: [{ id: 'scout', label: 'Scout', group: 'enemy' }] },
    };
    const tint = '#2f6bff';
    expect(validateValue(looks, {})).toEqual({ ok: true });
    expect(validateValue(looks, { 'group:enemy': { tint }, 'kind:scout': { tint } })).toEqual({ ok: true });
    /* The build may have dropped the kind: refusing it would lose every other colour with it. */
    expect(validateValue(looks, { 'kind:ogre': { tint } })).toEqual({ ok: true });
    const many = Object.fromEntries(Array.from({ length: 61 }, (_, at) => [`kind:k${at}`, { tint }]));
    for (const value of [
      null,
      { 'group:boss': { tint } },
      { scout: { tint } },
      { 'kind:No Spaces': { tint } },
      { [`kind:${'k'.repeat(65)}`]: { tint } },
      { 'group:enemy': { tint: 'blue' } },
      { 'group:enemy': { tint, size: 2 } },
      many,
    ])
      expect(validateValue(looks, value)).toEqual({ ok: false, reason: 'type' });
  });
  it('takes a list of different picks for a pool, and none when the pool is empty', () => {
    const pool: ControlDecl = { ...toggle, widget: { kind: 'asset', assetKind: 'music', list: true } };
    const track = { id: 't1:music/track@1' };
    expect(validateValue(pool, [track, { id: 't3:game/music' }])).toEqual({ ok: true });
    expect(validateValue(pool, [])).toEqual({ ok: true });
    expect(validateValue(pool, [track, { id: 't1:music/other@1' }, track])).toEqual({ ok: false, reason: 'duplicate' });
    for (const value of [track, null, [track, null], [track, { id: '../music' }], [{ ...track, clip: 'Slash' }]])
      expect(validateValue(pool, value)).toEqual({ ok: false, reason: 'type' });
    // Two clips of one model are two picks.
    const attacks: ControlDecl = { ...toggle, widget: { kind: 'asset', assetKind: 'animation', list: true } };
    const slash = { id: 't3:game/hero', clip: 'Slash' };
    expect(validateValue(attacks, [slash, { ...slash, clip: 'Stab' }])).toEqual({ ok: true });
    expect(validateValue(attacks, [slash, { ...slash }])).toEqual({ ok: false, reason: 'duplicate' });
  });
  it('lets a single music or sfx slot play nothing, but never an animation slot', () => {
    const slot = (assetKind: 'animation' | 'music' | 'sfx'): ControlDecl => ({
      ...toggle,
      widget: { kind: 'asset', assetKind },
    });
    expect(validateValue(slot('music'), null)).toEqual({ ok: true });
    expect(validateValue(slot('sfx'), null)).toEqual({ ok: true });
    expect(validateValue(slot('animation'), null)).toEqual({ ok: false, reason: 'type' });
    expect(validateValue(slot('music'), [])).toEqual({ ok: false, reason: 'type' });
    expect(validateValue(toggle, null)).toEqual({ ok: false, reason: 'type' });
  });
  it('checks primitive type, range, step, and declared options', () => {
    expect(validateValue(slider, 15)).toEqual({ ok: false, reason: 'range' });
    expect(validateValue(slider, 1.25)).toEqual({ ok: false, reason: 'range' });
    expect(validateValue(slider, 1.5)).toEqual({ ok: true });
    expect(validateValue(toggle, 'yes')).toEqual({ ok: false, reason: 'type' });
    expect(
      validateValue({ ...toggle, widget: { kind: 'choice', options: [{ value: 'blue', label: 'Blue' }] } }, 'red'),
    ).toEqual({ ok: false, reason: 'option' });
  });
});

describe('validateCommands', () => {
  it('accepts known controls with compatible scope, target, and value', () => {
    expect(
      validateCommands([slider, toggle], baseDoc(), [
        { op: 'set', control: 'world.gravity', targets: 'global', value: 9.5 },
        { op: 'set', control: 'door.locked', targets: [ids.entity], value: true },
      ]),
    ).toEqual({ ok: true });
  });

  it('reports unknown controls, bad scopes, missing targets, and invalid values', () => {
    const result = validateCommands([slider, toggle], baseDoc(), [
      { op: 'set', control: 'missing.control', targets: 'global', value: true },
      { op: 'set', control: 'door.locked', targets: 'global', value: true },
      { op: 'set', control: 'door.locked', targets: ['e_01BX5ZZKBKACTAV9WEVGEMMVRZ'], value: true },
      { op: 'set', control: 'door.locked', targets: [ids.entity], value: 'yes' },
    ]);
    expect(result).toEqual({
      ok: false,
      errors: [
        { path: 'commands.0.control', code: 'control_unknown' },
        { path: 'commands.1.targets', code: 'scope' },
        { path: 'commands.2.targets.0', code: 'target_unknown' },
        { path: 'commands.3.value', code: 'value_type' },
      ],
    });
  });
});

describe('values that depend on each other', () => {
  const number = (id: string, value: number, more: object = {}) =>
    ({
      ...{ id, label: id, scope: 'global', path: `/globals/${id}`, default: value },
      widget: { kind: 'slider', min: 1, max: 60, step: 1 },
      ...more,
    }) as ControlDecl;
  const controls = [
    number('rules.levels', 5),
    number('rules.start', 1, { below: { control: 'rules.levels' } }),
    number('rules.fall', 0, {
      widget: { kind: 'curve', min: 2, max: 60, step: 1, length: { control: 'rules.levels' } },
      default: [48, 38, 28, 20, 14],
    }),
  ];
  const set = (control: string, value: unknown) => ({ op: 'set' as const, control, targets: 'global' as const, value });
  const check = (...commands: Parameters<typeof validateCommands>[2][number][]) =>
    validateCommands(controls, baseDoc(), commands);
  const refused = (index: number, code: string) => ({
    ok: false,
    errors: [{ path: `commands.${index}.value`, code }],
  });

  /* Apart, each of these fits its own widget, and the game would refuse the design they make. */
  it('refuses a length without its curve, and a value above its limit', () => {
    expect(check(set('rules.levels', 7))).toEqual(refused(0, 'value_length'));
    expect(check(set('rules.fall', [48, 38]))).toEqual(refused(0, 'value_length'));
    expect(check(set('rules.start', 6))).toEqual(refused(0, 'value_below'));
  });

  it('compares the whole step, whatever its order', () => {
    const longer = set('rules.fall', [48, 38, 28, 20, 14, 14, 14]);
    expect(check(longer, set('rules.start', 7), set('rules.levels', 7))).toEqual({ ok: true });
  });

  it('knows from the design after it what a reset goes back to', () => {
    const doc = { ...baseDoc(), globals: { 'rules.levels': 7, 'rules.fall': [9, 8, 7, 6, 5, 4, 3] } };
    const reset = [{ op: 'reset' as const, control: 'rules.levels', targets: 'global' as const }];
    const after = { ...doc, globals: { 'rules.fall': doc.globals['rules.fall'] } };
    expect(validateCommands(controls, doc, reset, after)).toEqual(refused(0, 'value_length'));
    expect(validateCommands(controls, doc, reset)).toEqual({ ok: true });
    const build = { ...after, globals: { ...after.globals, 'rules.levels': 7 } };
    expect(validateCommands(controls, doc, reset, build)).toEqual({ ok: true });
  });

  it('leaves a design alone that was apart before, until one of the two is touched', () => {
    const doc = { ...baseDoc(), globals: { 'rules.start': 9 } };
    expect(validateCommands([...controls, slider], doc, [set('world.gravity', 9.5)])).toEqual({ ok: true });
  });
});

describe('validatePatches', () => {
  it.each([
    [[{ op: 'replace', path: ['entities', 0, 'props'], value: {} }], 'array_entities'],
    [[{ op: 'replace', path: ['secrets', 'token'], value: 'x' }], 'path_root'],
    [[{ op: 'replace', path: ['entities'], value: [] }], 'array_entities'],
  ] as const)('rejects invalid patches with code %s', (patches, code) => {
    expect(validatePatches(patches as unknown as Patch[])).toEqual({
      ok: false,
      errors: [{ path: 'patches.0.path', code }],
    });
  });

  it.each([
    [[{ op: 'remove', path: ['entities'] }], 'patches.0.path', 'required_root'],
    [[{ op: 'replace', path: ['globals'], value: [] }], 'patches.0.path', 'required_root'],
    [[{ op: 'replace', path: ['globals', 'gravity'] }], 'patches.0.value', 'value_required'],
  ] as const)('rejects patches that would invalidate a required root', (patches, path, code) => {
    expect(validatePatches(patches as unknown as Patch[])).toEqual({
      ok: false,
      errors: [{ path, code }],
    });
  });

  // JSON.parse keeps `__proto__` as an own key, as a decoded request body would.
  it.each([
    ['{"op":"replace","path":["globals","__proto__"],"value":1}', 'patches.0.path'],
    ['{"op":"replace","path":["entities","constructor"],"value":{}}', 'patches.0.path'],
    ['{"op":"replace","path":["globals","door"],"value":[[{"__proto__":{}}]]}', 'patches.0.value'],
    ['{"op":"add","path":["globals","door"],"value":{"a":{"__proto__":1}}}', 'patches.0.value'],
  ])('rejects reserved prototype keys in %s', (patch, path) => {
    expect(validatePatches([JSON.parse(patch) as Patch])).toEqual({
      ok: false,
      errors: [{ path, code: 'reserved_key' }],
    });
  });

  it('keeps constructor and prototype as ordinary value fields', () => {
    const value = { constructor: 1, nested: [{ prototype: null }] };
    expect(validatePatches([{ op: 'add', path: ['globals', 'door'], value }])).toEqual({ ok: true });
    expect(apply(baseDoc(), [{ op: 'add', path: ['globals', 'door'], value }]).globals.door).toEqual(value);
  });

  it('throws a typed error above the 256 KiB canonical cap', () => {
    expect(() => validatePatches([{ op: 'add', path: ['globals', 'large'], value: 'x'.repeat(300 * 1024) }])).toThrow(
      PatchTooLargeError,
    );
  });

  it('guards apply itself from invalid roots', () => {
    expect(() => apply(baseDoc(), [{ op: 'add', path: ['secrets', 'token'], value: 'x' }])).toThrow(InvalidPatchError);
    expect(() => apply(baseDoc(), [{ op: 'remove', path: ['entities'] }])).toThrow(InvalidPatchError);
    expect(() => apply(baseDoc(), [{ op: 'replace', path: ['globals', 'gravity'] }])).toThrow(InvalidPatchError);
    // Without the guard, immer's clone turns the own `__proto__` key into the object's prototype.
    const polluted = JSON.parse('{"op":"replace","path":["globals","door"],"value":[{"__proto__":{}}]}') as Patch;
    expect(() => apply(baseDoc(), [polluted])).toThrow(InvalidPatchError);
  });
});
