import { describe, expect, it } from 'vitest';

import { gameManifestSchema } from '../src/game.js';
import { actionFrameSchema, controlSetSchema, hostControlSetSchema } from '../src/input.js';
import { loadJson } from './helpers.js';

const frame = () => loadJson<Record<string, unknown>>('fixtures/input.v1.json');

describe('pointer input contract', () => {
  const pointer = { position: 'position', primary: 'primary', secondary: 'secondary', drag: 'drag', zoom: 'zoom' };
  const pointerSet = { layout: 'tap', kind: 'pointer', pointer, buttons: [] } as const;

  it('accepts an opt-in pointer set on the backwards-compatible tap layout', () => {
    expect(controlSetSchema.parse(pointerSet)).toEqual(pointerSet);
    expect(hostControlSetSchema.parse(pointerSet)).toEqual(pointerSet);
    expect(hostControlSetSchema.parse({ layout: 'tap', buttons: [], futureControl: true })).toMatchObject({
      layout: 'tap',
      futureControl: true,
    });
    expect(controlSetSchema.safeParse({ ...pointerSet, layout: 'stick' }).success).toBe(false);
    expect(controlSetSchema.safeParse({ ...pointerSet, pointer: { ...pointer, drag: pointer.primary } }).success).toBe(
      false,
    );
    expect(controlSetSchema.safeParse({ ...pointerSet, pointer: undefined }).success).toBe(false);
    expect(controlSetSchema.safeParse({ ...pointerSet, kind: undefined }).success).toBe(false);
    expect(controlSetSchema.safeParse({ ...pointerSet, padButtons: ['yes'] }).success).toBe(false);
    expect(controlSetSchema.safeParse({ layout: 'tap', buttons: [], padButtons: ['yes'] }).success).toBe(true);
  });

  it('ignores newer host control kinds while keeping authored pointer controls strict', () => {
    const future = { layout: 'tap', kind: 'future-control', buttons: [] };
    expect(hostControlSetSchema.parse(future)).toMatchObject({ layout: 'tap', kind: undefined, buttons: [] });
    expect(controlSetSchema.safeParse(future).success).toBe(false);
    expect(hostControlSetSchema.safeParse({ ...pointerSet, pointer: undefined }).success).toBe(false);
    expect(hostControlSetSchema.safeParse({ ...pointerSet, layout: 'stick' }).success).toBe(false);
  });

  it('validates pointer action kinds and names against the manifest', () => {
    const manifest = loadJson<Record<string, unknown>>('fixtures/game.v1.json');
    const actions = { position: 'stick', primary: 'button', secondary: 'button', drag: 'button', zoom: 'axis' };
    const controls = { gameplay: pointerSet };
    expect(gameManifestSchema.safeParse({ ...manifest, inputs: { controls, actions } }).success).toBe(true);
    expect(
      gameManifestSchema.safeParse({ ...manifest, inputs: { controls, actions: { ...actions, zoom: 'stick' } } }).error
        ?.issues[0]?.path,
    ).toEqual(['inputs', 'controls', 'gameplay', 'pointer', 'zoom']);
    const withoutDrag: Record<string, string> = { ...actions };
    delete withoutDrag.drag;
    expect(gameManifestSchema.safeParse({ ...manifest, inputs: { controls, actions: withoutDrag } }).success).toBe(
      false,
    );
  });

  it('adds PC actions without changing the published tap and cursor fields', () => {
    const manifest = loadJson<Record<string, unknown>>('fixtures/game.v1.json');
    const actions = {
      position: 'stick',
      primary: 'button',
      secondary: 'button',
      drag: 'button',
      zoom: 'axis',
      walk: 'stick',
      look: 'stick',
    };
    const gameplay = { ...pointerSet, pc: { walk: 'walk', look: 'look' } };
    const inputs = { controls: { gameplay }, actions };
    expect(gameManifestSchema.parse({ ...manifest, inputs }).inputs.controls?.gameplay).toEqual(gameplay);
    expect(controlSetSchema.safeParse({ ...gameplay, pc: { walk: 'position', look: 'look' } }).success).toBe(false);
    expect(controlSetSchema.safeParse({ layout: 'tap', buttons: [], pc: gameplay.pc }).success).toBe(false);
    expect(
      gameManifestSchema.safeParse({ ...manifest, inputs: { ...inputs, actions: { ...actions, look: 'axis' } } }).error
        ?.issues[0]?.path,
    ).toEqual(['inputs', 'controls', 'gameplay', 'pc', 'look']);
    expect(actionFrameSchema.parse({ ...frame(), source: 'pointer', relativeLook: 'look' }).relativeLook).toBe('look');
  });
});
