import { afterEach, describe, expect, it, vi } from 'vitest';

import { controlSetSchema, hostControlSetSchema } from '@ogm/contracts/input';
import type { GameManifest } from '@ogm/contracts/game';

import { TouchOverlay } from './overlay.js';

/*
 * Kevin, 2026-12-18 (#3401): "when unspecified, make OGM default button layout the standard top, left, right, bottom.
 * let games override, keep all games as they are except loki, let it default but make attack bottom and bigger".
 */

afterEach(() => document.body.replaceChildren());

type Inputs = GameManifest['inputs'];
type ControlSet = NonNullable<Inputs['controls']>[string];

function mount(inputs: Inputs, touchSide: 'left' | 'right' = 'right') {
  const layer = document.createElement('div');
  document.body.append(layer);
  const overlay = new TouchOverlay({
    layer,
    inputs,
    touch: 'stick',
    playerIndex: 0,
    onFrame: vi.fn(),
    coarsePointer: () => true,
  });
  overlay.setTouchSide(touchSide);
  const button = (action: string) => layer.querySelector<HTMLElement>(`[data-action="${action}"]`)!;
  const box = (action: string) => {
    const { left, right, bottom, width } = button(action).style;
    return { left, right, bottom, width };
  };
  /* Centre height of the stick and of a button, from the bottom edge. */
  const middle = (element: HTMLElement) => parseFloat(element.style.bottom) + parseFloat(element.style.height) / 2;
  const stick = () => layer.querySelector<HTMLElement>('[data-stick="move"]')!;
  return { layer, button, box, middle, stick };
}

/** A game that declares stick and button actions but no control set. */
function undeclared(count: number, touchSide?: 'left' | 'right') {
  const actions: Inputs['actions'] = { move: 'stick' };
  for (const action of ['a', 'b', 'c', 'd', 'e'].slice(0, count)) actions[action] = 'button';
  return mount({ actions }, touchSide);
}

const buttons = (...actions: string[]) =>
  actions.map((action) => ({ action, icon: 'action' as const, label: action, behavior: 'tap' as const }));

function declared(set: Partial<ControlSet>) {
  return mount({
    actions: { move: 'stick', a: 'button', b: 'button', l: 'button', r: 'button' },
    controls: { gameplay: { layout: 'stick', stick: 'move', buttons: buttons('a', 'b', 'l', 'r'), ...set } },
  });
}

/* The diamond's centre is 106px in from the right edge and 106px up; each slot is 50px from it. */
const slot = {
  top: { left: 'auto', right: '80px', bottom: '130px', width: '52px' },
  left: { left: 'auto', right: '130px', bottom: '80px', width: '52px' },
  right: { left: 'auto', right: '30px', bottom: '80px', width: '52px' },
  bottom: { left: 'auto', right: '80px', bottom: '30px', width: '52px' },
};

describe('default diamond for a game with no control set', () => {
  it.each([
    [1, ['top']],
    [2, ['top', 'left']],
    [3, ['top', 'left', 'right']],
    [4, ['top', 'left', 'right', 'bottom']],
  ] as const)('places %i declared buttons top, left, right, bottom in order', (count, slots) => {
    const { box, button } = undeclared(count);
    slots.forEach((name, index) => {
      const action = 'abcd'[index]!;
      expect(button(action).dataset.ogmDiamond).toBe(name);
      expect(box(action)).toEqual(slot[name]);
      expect(button(action).hasAttribute('data-ogm-compact-button')).toBe(false);
    });
  });

  it('mirrors for a left hand, like the cluster', () => {
    const { box } = undeclared(3, 'left');
    expect(box('b')).toEqual({ ...slot.left, left: '130px', right: 'auto' });
    expect(box('c')).toEqual({ ...slot.right, left: '30px', right: 'auto' });
  });

  /* Kevin, 2026-12-18 on the first stills: "line up center of buttons with center of joystick". */
  it.each(['right', 'left'] as const)('lines the stick up with the diamond centre (%s hand)', (hand) => {
    const { button, middle, stick } = undeclared(4, hand);
    expect(middle(stick())).toBe(106);
    expect([middle(button('b')), middle(button('c'))]).toEqual([106, 106]);
    expect(stick().style[hand === 'right' ? 'left' : 'right']).toBe('24px');
  });

  it('keeps the cluster for five buttons, which a diamond cannot hold', () => {
    const { button } = undeclared(5);
    expect(button('a').dataset.ogmDiamond).toBeUndefined();
    expect(button('a').style.width).toBe('64px');
  });
});

describe('a declared layout', () => {
  it('keeps today’s cluster when a control set names no button layout', () => {
    const { box, button } = declared({});
    expect(button('a').dataset.ogmDiamond).toBeUndefined();
    expect(box('a')).toEqual({ left: 'auto', right: '24px', bottom: '24px', width: '64px' });
    expect(box('b')).toEqual({ left: 'auto', right: '110px', bottom: '34px', width: '44px' });
    expect(button('a').hasAttribute('data-ogm-compact-button')).toBe(true);
    expect(declared({}).stick().style.bottom).toBe('24px');
  });

  it('leaves positioned buttons at their edge and fills the diamond with the rest', () => {
    const { button } = declared({
      buttonLayout: 'diamond',
      buttons: [...buttons('a', 'b'), { ...buttons('l')[0]!, position: 'mid-right' }, ...buttons('r')],
    });
    expect(button('l').dataset.ogmDiamond).toBeUndefined();
    expect(button('l').dataset.ogmMid).toBe('right');
    expect(['a', 'b', 'r'].map((action) => button(action).dataset.ogmDiamond)).toEqual(['top', 'left', 'right']);
  });

  it('keeps the cluster for a layout or slot this host predates, so a newer game still plays', () => {
    const set = hostControlSetSchema.parse({
      layout: 'stick',
      stick: 'move',
      buttonLayout: 'hex',
      buttons: [{ ...buttons('a')[0], slot: 'middle' }],
    });
    expect([set.buttonLayout, set.buttons[0]!.slot]).toEqual([undefined, undefined]);
    expect(declared(set as ControlSet).button('a').dataset.ogmDiamond).toBeUndefined();
  });

  it('keeps the cluster when a set asks for it by name', () => {
    expect(declared({ buttonLayout: 'cluster' }).button('a').dataset.ogmDiamond).toBeUndefined();
  });

  it('opts into the diamond with buttonLayout', () => {
    const { box } = declared({ buttonLayout: 'diamond' });
    expect([box('a'), box('b'), box('l'), box('r')]).toEqual([slot.top, slot.left, slot.right, slot.bottom]);
  });
});

describe('the primary button', () => {
  /* House of Loki: the default diamond, with attack at the bottom and bigger. */
  const loki = () =>
    declared({
      buttonLayout: 'diamond',
      buttons: [{ ...buttons('a')[0]!, primary: true, slot: 'bottom' }, ...buttons('b', 'l', 'r')],
    });

  it('takes its slot and the other buttons fill the rest in order', () => {
    const { button } = loki();
    expect(['a', 'b', 'l', 'r'].map((action) => button(action).dataset.ogmDiamond)).toEqual([
      'bottom',
      'top',
      'left',
      'right',
    ]);
  });

  it('is drawn bigger, centred on its slot', () => {
    const { box, button } = loki();
    expect(box('a')).toEqual({ left: 'auto', right: '74px', bottom: '24px', width: '64px' });
    expect(button('a').style.height).toBe('64px');
    expect(button('a').querySelector<HTMLElement>('[data-icon]')!.style.width).toBe('32px');
    expect(box('b').width).toBe('52px');
  });
});

describe('control set schema', () => {
  const set = (extra: object, ...list: object[]) =>
    controlSetSchema.safeParse({ layout: 'stick', stick: 'move', buttons: list.length ? list : buttons('a'), ...extra })
      .success;

  it('accepts a primary with a slot in a diamond', () => {
    expect(set({ buttonLayout: 'diamond' }, { ...buttons('a')[0], primary: true, slot: 'bottom' })).toBe(true);
  });

  it('refuses slots or primary outside a diamond, a shared slot, two primaries and a fifth button', () => {
    expect(set({}, { ...buttons('a')[0], slot: 'top' })).toBe(false);
    expect(set({}, { ...buttons('a')[0], primary: true })).toBe(false);
    const [a, b] = buttons('a', 'b');
    expect(set({ buttonLayout: 'diamond' }, { ...a, slot: 'top' }, { ...b, slot: 'top' })).toBe(false);
    expect(set({ buttonLayout: 'diamond' }, { ...a, primary: true }, { ...b, primary: true })).toBe(false);
    expect(set({ buttonLayout: 'diamond' }, ...buttons('a', 'b', 'c', 'd', 'e'))).toBe(false);
  });
});
