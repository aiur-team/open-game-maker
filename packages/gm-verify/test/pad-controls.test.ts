import { describe, expect, it } from 'vitest';
import { padControls } from '../app-capture/pad-controls.js';
import type { Page } from 'playwright';
import { InputHand } from '../app-capture/input-hands.js';
import { planInputCheck, type InputPlan, type InputWay } from '../src/qa/input-check.js';

const button = (action: string, more = {}) => ({ action, icon: 'use', label: action, behavior: 'tap', ...more });
const plan = (actions: object, controls: object, more: object = {}, portable = {}) =>
  planInputCheck({ inputs: { actions, controls, ...more }, portable });
const pad = (...args: Parameters<typeof plan>) => {
  const made = plan(args[0], { gameplay: args[1] }, ...args.slice(2));
  return padControls('gameplay', made.sets.gameplay!, made);
};
const offered = (way: InputWay, made: InputPlan) =>
  new InputHand(way, {} as Page, made, undefined).controls('title').map(({ name, sets, untried, aims }) => ({
    ...{ name, sets },
    ...(untried ? { untried } : {}),
    ...(aims ? { aims } : {}),
  }));

describe('the controls of a game on a controller', () => {
  it('are where the app puts them: a stick, and a button at its place in the diamond', () => {
    const found = pad(
      { move: 'stick', jump: 'button', hit: 'button' },
      {
        ...{ layout: 'stick', stick: 'move', buttonLayout: 'diamond' },
        buttons: [button('jump', { slot: 'right' }), button('hit', { slot: 'bottom' })],
      },
    );
    expect(found.map(({ name }) => name)).toEqual([
      ...['right', 'down', 'left', 'up'].map((way) => `move.${way} (leftStick)`),
      'jump (east)',
      'hit (south)',
    ]);
    expect(found[0]).toMatchObject({ buttons: [], axes: [1, 0] });
    expect(found[4]).toMatchObject({ buttons: ['east'], axes: [] });
  });

  it('have the second stick on the right', () => {
    const found = pad(
      { move: 'stick', aim: 'stick' },
      { layout: 'two-stick', stick: 'move', secondStick: 'aim', buttons: [] },
    );
    expect(found.find(({ name }) => name === 'aim.up (rightStick)')).toMatchObject({ axes: [0, 0, 0, -1] });
  });

  const two = { layout: 'tap', buttons: [button('hit'), button('bag')] };
  const names = (found: { name: string }[]) => found.map(({ name }) => name);

  it('are where the game moves them: its own places, and the maps of an imported game', () => {
    const actions = { hit: 'button', bag: 'button' };
    expect(names(pad(actions, two, {}, { pad: { hit: 'r1' } }))).toEqual(['hit (r1)', 'bag (south)']);
    const maps = { externalGamepadMappings: { gameplay: { hit: 'y' } }, externalPauseAction: 'bag' };
    expect(names(pad(actions, two, maps))).toEqual(['hit (north)', 'bag (start)']);
    /* The host leaves Start to the declared pause alone. */
    const both = { ...maps, externalGamepadMappings: { gameplay: { hit: 'start' } } };
    expect(names(pad(actions, two, both))).toEqual(['bag (start)', 'hit']);
  });

  it('names a button that has no place there', () => {
    const many = Array.from({ length: 12 }, (_, index) => `b${index}`);
    const found = pad(Object.fromEntries(many.map((name) => [name, 'button'])), {
      layout: 'tap',
      ...{ buttons: many.slice(0, 4).map((name) => button(name)), padButtons: many.slice(4) },
    });
    expect(found).toHaveLength(12);
    expect(found.filter(({ buttons }) => !buttons.length).length).toBeGreaterThan(0);
  });
});

describe('the controls of play', () => {
  const made = plan(
    { move: 'stick', aim: 'stick', turn: 'stick', hit: 'button', row: 'button', go: 'button' },
    {
      title: { layout: 'tap', buttons: [button('go')] },
      intro: { layout: 'tap', buttons: [] },
      gameplay: {
        ...{ layout: 'two-stick', stick: 'move', secondStick: 'aim' },
        buttons: [button('hit', { dragStick: 'turn' })],
      },
      boat: { layout: 'stick', stick: 'move', buttons: [button('row')] },
    },
  );
  Object.assign(made, { bindings: { KeyH: 'hit', KeyR: 'row', KeyG: 'go', KeyX: 'extra' } });

  it.each(['touch', 'mouse', 'controller'] as const)('are those of every set of play (%s)', (way) => {
    const found = offered(way, made);
    const plain = Object.fromEntries(found.map((one) => [one.name.split(' (')[0], one]));
    expect(plain['move.left']).toMatchObject({ sets: ['gameplay', 'boat'] });
    expect(plain['move.left']).not.toHaveProperty('aims');
    expect(plain['aim.left']).toMatchObject({ sets: ['gameplay'], aims: true });
    expect(plain.hit).toMatchObject({ sets: ['gameplay'] });
    expect(plain.row).toMatchObject({ sets: ['boat'] });
    expect(plain).not.toHaveProperty('go');
    if (way !== 'controller') expect(plain.turn).toMatchObject({ untried: 'dragged from a button' });
  });

  it('are the keys of their actions, and those of no set', () => {
    expect(offered('keyboard', made)).toEqual([
      { name: 'hit (KeyH)', sets: ['gameplay'] },
      { name: 'row (KeyR)', sets: ['boat'] },
      { name: 'extra (KeyX)', sets: undefined },
    ]);
  });
});
