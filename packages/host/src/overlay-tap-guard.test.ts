import { afterEach, describe, expect, it, vi } from 'vitest';

import { guardReplacedTaps } from './overlay-tap-guard.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/* jsdom lays nothing out: every button stands on the same 60px square. */
const square = { left: 300, right: 360, top: 700, bottom: 760, width: 60, height: 60 } as DOMRect;

function setUp() {
  const layer = document.createElement('div');
  document.body.append(layer);
  let time = 1_000;
  guardReplacedTaps(layer, () => time);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(square);
  const pressed: string[] = [];
  /** The layer's buttons become this set, as the overlay renders a new one. */
  const show = (action: string) => {
    const button = document.createElement('button');
    button.dataset.action = action;
    button.addEventListener('pointerdown', () => pressed.push(action));
    layer.replaceChildren(button);
  };
  const tap = (at: number) => {
    time = at;
    const button = layer.querySelector('button')!;
    for (const type of ['pointerdown', 'pointerup']) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      button.dispatchEvent(Object.assign(event, { pointerId: 1, clientX: 330, clientY: 730 }));
    }
  };
  return { show, tap, pressed, layer };
}

describe('guardReplacedTaps', () => {
  it('lets a new button work at once when nobody was tapping its spot', () => {
    const { show, tap, pressed } = setUp();
    show('back');
    tap(1_100);
    expect(pressed).toEqual(['back']);
  });

  it('drops a quick tap meant for the button that stood there before the set changed', () => {
    const { show, tap, pressed } = setUp();
    show('attack');
    tap(2_000);
    show('back');
    tap(2_400);
    expect(pressed).toEqual(['attack']);
    tap(3_000);
    expect(pressed).toEqual(['attack', 'back']);
  });

  it('holds back nothing while the action that was tapped is still on screen, as after a redraw or a turn', () => {
    const { tap, pressed, layer } = setUp();
    const add = (action: string) => {
      const button = document.createElement('button');
      button.dataset.action = action;
      button.addEventListener('pointerdown', () => pressed.push(action));
      layer.append(button);
      return button;
    };
    add('jump');
    tap(1_000);
    /* A redraw put "run" on the spot where "jump" was; a new "jump" stands elsewhere. */
    layer.replaceChildren();
    add('jump');
    const run = add('run');
    run.dispatchEvent(
      Object.assign(new Event('pointerdown', { bubbles: true }), { pointerId: 2, clientX: 330, clientY: 730 }),
    );
    expect(pressed).toEqual(['jump', 'run']);
  });

  it('never holds back quick taps on the same button', () => {
    const { show, tap, pressed } = setUp();
    show('attack');
    for (const at of [1_000, 1_100, 1_200]) tap(at);
    expect(pressed).toEqual(['attack', 'attack', 'attack']);
  });
});
