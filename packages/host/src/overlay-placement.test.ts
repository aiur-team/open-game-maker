import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ControllerLayout } from '@ogm/contracts/controller';
import type { GameManifest } from '@ogm/contracts/game';

import { TouchOverlay } from './overlay.js';
import { needsRedraw, withLayoutSet } from './overlay-placement.js';

/*
 * Kevin, 2026-12-18 (#3402): "OGM owns controller setup, games just store config ... let players set controller layout,
 * button size, mapping". 2026-12-20: "users should be capable of placing buttons anywhere, not just the preset layouts".
 */

afterEach(() => document.body.replaceChildren());

const inputs: GameManifest['inputs'] = {
  actions: { move: 'stick', attack: 'button', block: 'button' },
  controls: {
    gameplay: {
      layout: 'stick',
      stick: 'move',
      buttons: [
        { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' },
        { action: 'block', icon: 'block', label: 'Block', behavior: 'hold' },
      ],
    },
  },
};

function mount(shape: 'portrait' | 'landscape' = 'portrait', game = inputs) {
  const layer = document.createElement('div');
  const [width, height] = shape === 'portrait' ? [390, 844] : [844, 390];
  Object.defineProperty(layer, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(layer, 'clientHeight', { value: height, configurable: true });
  document.body.append(layer);
  const overlay = new TouchOverlay({
    layer,
    inputs: game,
    touch: 'stick',
    playerIndex: 0,
    onFrame: vi.fn(),
    coarsePointer: () => true,
  });
  overlay.setOnScreenControls('show');
  const control = (selector: string) => layer.querySelector<HTMLElement>(selector)!;
  return { overlay, control };
}

const pinned = (element: HTMLElement) => ({
  left: element.style.getPropertyValue('left'),
  top: element.style.getPropertyValue('top'),
  scale: element.style.getPropertyValue('scale'),
  important: element.style.getPropertyPriority('left'),
});

describe('controller layout placement', () => {
  it('pins a placed control anywhere on screen at its size, over the host’s own place', () => {
    const { overlay, control } = mount();
    const before = control('[data-action="attack"]').style.right;
    overlay.setControllerLayout({ version: 1, portrait: { 'button:block': { x: 0.25, y: 0.1, size: 1.5 } } });
    expect(pinned(control('[data-action="block"]'))).toEqual({
      left: '25%',
      top: '10%',
      scale: '1.5',
      important: 'important',
    });
    /* An unplaced control keeps the host's place. */
    expect(control('[data-action="attack"]').style.right).toBe(before);
  });

  it('places by the screen’s shape: landscape places on a landscape screen only', () => {
    const layout: ControllerLayout = { version: 1, portrait: { 'stick:move': { x: 0.5, y: 0.5 } } };
    const landscape = mount('landscape');
    landscape.overlay.setControllerLayout(layout);
    expect(landscape.control('[data-stick="move"]').style.getPropertyValue('top')).toBe('');
    landscape.overlay.setControllerLayout({ ...layout, landscape: { 'stick:move': { x: 0.2, y: 0.7 } } });
    expect(pinned(landscape.control('[data-stick="move"]')).left).toBe('20%');
  });

  it('redraws the host’s own place when a control loses its place (Reset)', () => {
    const { overlay, control } = mount();
    const host = control('[data-action="block"]').style.right;
    overlay.setControllerLayout({ version: 1, portrait: { 'button:block': { x: 0.25, y: 0.1 } } });
    overlay.setControllerLayout(undefined);
    expect(control('[data-action="block"]').style.right).toBe(host);
    expect(control('[data-action="block"]').style.getPropertyValue('top')).toBe('');
  });

  it('draws the layout’s set in place of the game’s (a preset), keeping the game’s other screens', () => {
    const { overlay, control } = mount();
    overlay.setControllerLayout({
      version: 1,
      set: {
        layout: 'dpad',
        stick: 'move',
        buttons: [{ action: 'block', icon: 'block', label: 'Block', behavior: 'hold' }],
      },
    });
    expect(control('[data-ogm-dpad]')).not.toBeNull();
    expect(control('[data-action="attack"]')).toBeNull();
  });

  it('keeps what only the game decides, its touches and its controller-only actions, in a layout’s set', () => {
    const own = { touchEvents: true, padButtons: ['attack'] };
    const game = { ...inputs, controls: { gameplay: { ...inputs.controls!.gameplay!, ...own } } };
    const set = { layout: 'stick' as const, stick: 'move', buttons: [] };
    expect(withLayoutSet(game, { version: 1, set }).controls!.gameplay).toEqual({ ...set, ...own });
    expect(withLayoutSet(inputs, { version: 1, set }).controls!.gameplay).toEqual(set);
  });

  it('draws the set for a sideways screen there alone, and a layout’s own set in both shapes', () => {
    const low = { layout: 'tap' as const, buttons: [inputs.controls!.gameplay!.buttons[1]!] };
    const game = { ...inputs, controls: { gameplay: { ...inputs.controls!.gameplay!, landscape: 'low' }, low } };
    const portrait = mount('portrait', game);
    expect(portrait.control('[data-stick="move"]')).not.toBeNull();
    const landscape = mount('landscape', game);
    expect(landscape.control('[data-stick="move"]')).toBeNull();
    expect(landscape.control('[data-action="block"]')).not.toBeNull();
    const place = { 'button:block': { x: 0.5, y: 0.5 } } as const;
    landscape.overlay.setControllerLayout({ version: 1, landscape: place });
    expect(landscape.control('[data-stick="move"]')).toBeNull();
    expect(pinned(landscape.control('[data-action="block"]')).left).toBe('50%');
    const set = { layout: 'dpad' as const, stick: 'move', buttons: [] };
    landscape.overlay.setControllerLayout({ version: 1, set });
    expect(landscape.control('[data-ogm-dpad]')).not.toBeNull();
  });

  it('ignores a set naming an action the game no longer declares, so the game’s own controls show', () => {
    const stale: ControllerLayout = { version: 1, set: { layout: 'stick', stick: 'walk', buttons: [] } };
    expect(withLayoutSet(inputs, stale)).toBe(inputs);
  });

  it('moving a placed control re-pins it without a redraw; a changed set redraws', () => {
    const a: ControllerLayout = { version: 1, portrait: { 'button:block': { x: 0.1, y: 0.1 } } };
    expect(needsRedraw(a, { version: 1, portrait: { 'button:block': { x: 0.9, y: 0.9 } } })).toBe(false);
    expect(needsRedraw(a, { version: 1 })).toBe(true);
    expect(needsRedraw(undefined, { version: 1, set: { layout: 'dpad', stick: 'move', buttons: [] } })).toBe(true);
  });

  it('applies the player’s layout and never passes it on to the game; an invalid one is ignored', () => {
    const { overlay, control } = mount();
    const layout = { version: 1, portrait: { 'button:block': { x: 0.5, y: 0.5 } } } as const;
    const settings = { mute: false, volume: 1, textScale: 1, reduceMotion: false };
    expect(overlay.applySettings({ ...settings, controllerLayout: layout })).toEqual(settings);
    expect(pinned(control('[data-action="block"]')).left).toBe('50%');
    overlay.applySettings({ ...settings, controllerLayout: { version: 2 } as never });
    expect(control('[data-action="block"]').style.getPropertyPriority('left')).toBe('');
  });
});

describe('controller layout on a turning screen', () => {
  it('releases a held button when the screen turns, so a redraw never leaves the game holding it', () => {
    let turn = () => undefined as void;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          turn = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const size = { width: 390, height: 844 };
    const layer = document.createElement('div');
    Object.defineProperty(layer, 'clientWidth', { get: () => size.width });
    Object.defineProperty(layer, 'clientHeight', { get: () => size.height });
    document.body.append(layer);
    const onFrame = vi.fn();
    const overlay = new TouchOverlay({
      layer,
      inputs,
      touch: 'stick',
      playerIndex: 0,
      onFrame,
      coarsePointer: () => true,
    });
    overlay.setOnScreenControls('show');
    overlay.setControllerLayout({ version: 1, landscape: { 'button:block': { x: 0.5, y: 0.5 } } });
    turn();
    const block = layer.querySelector<HTMLElement>('[data-action="block"]')!;
    const down = Object.assign(new Event('pointerdown', { bubbles: true, cancelable: true }), {
      pointerId: 1,
      clientX: 0,
      clientY: 0,
    });
    block.dispatchEvent(down);
    expect(onFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: expect.objectContaining({ block: true }) }),
    );
    Object.assign(size, { width: 844, height: 390 });
    turn();
    expect(onFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: expect.objectContaining({ block: false }) }),
    );
    expect(layer.querySelector<HTMLElement>('[data-action="block"]')!.style.getPropertyValue('left')).toBe('50%');
    overlay.dispose();
    vi.unstubAllGlobals();
  });
});

describe('controller layout icons and floating areas', () => {
  it('draws a placed button with the layout’s icon, or blank, and back to its own when the icon goes', () => {
    const { overlay, control } = mount();
    const block = () => control('[data-action="block"] [data-icon]');
    overlay.setControllerLayout({ version: 1, portrait: { 'button:block': { x: 0.5, y: 0.5, icon: 'heart' } } });
    expect(block().dataset.icon).toBe('heart');
    expect(block().innerHTML).toContain('<svg');
    overlay.setControllerLayout({ version: 1, portrait: { 'button:block': { x: 0.5, y: 0.5, icon: 'none' } } });
    expect(block().dataset.icon).toBe('none');
    expect(block().innerHTML).toBe('');
    overlay.setControllerLayout({ version: 1, portrait: { 'button:block': { x: 0.5, y: 0.5 } } });
    expect(block().dataset.icon).toBe('block');
  });

  it('puts the layout’s icon on a stick’s nub', () => {
    const { overlay, control } = mount();
    overlay.setControllerLayout({ version: 1, portrait: { 'stick:move': { x: 0.2, y: 0.8, icon: 'run' } } });
    expect(control('[data-stick="move"] [data-icon]').dataset.icon).toBe('run');
  });

  it('moves a floating stick’s area anywhere on screen, and plays from a touch inside it', () => {
    const onFrame = vi.fn();
    const layer = document.createElement('div');
    Object.defineProperty(layer, 'clientWidth', { value: 390 });
    Object.defineProperty(layer, 'clientHeight', { value: 844 });
    document.body.append(layer);
    const overlay = new TouchOverlay({
      layer,
      inputs,
      touch: 'stick',
      playerIndex: 0,
      onFrame,
      coarsePointer: () => true,
    });
    overlay.setOnScreenControls('show');
    const zone = { x: 0.1, y: 0.2, width: 0.4, height: 0.3 };
    overlay.setControllerLayout({ version: 1, portrait: { 'stick:move': { x: 0.3, y: 0.35, zone } } });
    const area = layer.querySelector<HTMLElement>('[data-ogm-stick-zone="move"]')!;
    expect([area.style.left, area.style.top, area.style.width, area.style.height]).toEqual([
      '10%',
      '20%',
      '40%',
      '30%',
    ]);
    expect([area.style.bottom, area.style.getPropertyPriority('top')]).toEqual(['auto', 'important']);
    area.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, clientX: 100, clientY: 250, bubbles: true }));
    area.dispatchEvent(new PointerEvent('pointermove', { pointerId: 3, clientX: 140, clientY: 250, bubbles: true }));
    expect(onFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ actions: expect.objectContaining({ move: { x: expect.any(Number), y: 0 } }) }),
    );
    overlay.dispose();
  });

  it('draws again when a place drops its icon or floating area', () => {
    const place = { x: 0.5, y: 0.5 };
    const zone = { x: 0, y: 0, width: 0.5, height: 0.5 };
    expect(
      needsRedraw(
        { version: 1, portrait: { 'button:a': { ...place, icon: 'heart' } } },
        { version: 1, portrait: { 'button:a': place } },
      ),
    ).toBe(true);
    expect(
      needsRedraw(
        { version: 1, portrait: { 'stick:m': { ...place, zone } } },
        { version: 1, portrait: { 'stick:m': place } },
      ),
    ).toBe(true);
    expect(
      needsRedraw(
        { version: 1, portrait: { 'button:a': { ...place, icon: 'heart' } } },
        { version: 1, portrait: { 'button:a': { x: 0.2, y: 0.2, icon: 'heart' } } },
      ),
    ).toBe(false);
  });
});

/* `gm check controls` refuses it, but a published game may have it. */
it.each(['low', 'flat'])('draws and turns a pointer set that names %s for a sideways screen', (landscape) => {
  const watching: [() => void, Element][] = [];
  const Resize = class {
    constructor(private readonly call: () => void) {}
    observe = (element: Element) => watching.push([this.call, element]);
    disconnect() {}
  };
  vi.stubGlobal('ResizeObserver', Resize);
  try {
    const pointer = { position: 'at', primary: 'hit', secondary: 'alt', drag: 'drag', zoom: 'zoom' };
    const mouse = { layout: 'tap' as const, kind: 'pointer' as const, pointer, buttons: [] };
    const actions = { at: 'stick', hit: 'button', alt: 'button', drag: 'button', zoom: 'axis' } as const;
    const controls = { gameplay: { ...mouse, landscape }, low: mouse, flat: inputs.controls!.gameplay! };
    const { overlay, control } = mount('portrait', { actions: { ...inputs.actions, ...actions }, controls });
    expect(control('[data-stick="move"]')).toBeNull();
    const layer = document.body.lastElementChild!;
    Object.defineProperty(layer, 'clientWidth', { value: 844 });
    Object.defineProperty(layer, 'clientHeight', { value: 390 });
    for (const [call, element] of [...watching]) if (element === layer) call();
    expect(control('[data-stick="move"]') !== null).toBe(landscape === 'flat');
    overlay.dispose();
  } finally {
    vi.unstubAllGlobals();
  }
});

/* The creator, 2027-01-02 (#3402): "a user can customize on top of a game but the game maker sets defaults via editor". */
describe('the layout the maker gives every player', () => {
  const maker: ControllerLayout = {
    version: 1,
    portrait: { 'button:block': { x: 0.25, y: 0.1, size: 1.5 } },
    landscape: { 'button:block': { x: 0.75, y: 0.2, size: 1.5 }, 'button:attack': { x: 0.9, y: 0.6 } },
  };
  const design = (globals: Record<string, unknown>) => ({
    doc: { schemaVersion: 1, globals, entities: {} },
    patches: [
      { op: 'replace' as const, path: ['globals', 'host.controller'], value: globals['host.controller'] },
      { op: 'replace' as const, path: ['globals', 'hero.hearts'], value: 5 },
    ],
  });
  const own: ControllerLayout = { version: 1, portrait: { 'button:block': { x: 0.5, y: 0.5, size: 0.8 } } };
  const block = ({ control }: ReturnType<typeof mount>) => pinned(control('[data-action="block"]'));

  it('shows it to a player without a layout, and the game’s own again once the maker takes it back', () => {
    const view = mount();
    view.overlay.placement.forGame('design.apply', design({ 'host.controller': maker }));
    expect(block(view)).toMatchObject({ left: '25%', top: '10%', scale: '1.5', important: 'important' });
    view.overlay.placement.forGame('design.apply', design({ 'host.controller': null }));
    expect(block(view).important).toBe('');
  });

  it('keeps a player’s own where the player made one, upright and sideways each by itself', () => {
    const [upright, sideways] = [mount('portrait'), mount('landscape')];
    for (const { overlay } of [upright, sideways]) {
      overlay.setControllerLayout(own);
      overlay.placement.forGame('design.apply', design({ 'host.controller': maker }));
    }
    expect(block(upright)).toMatchObject({ left: '50%', top: '50%', scale: '0.8' });
    /* The maker's place, in the size the player chose. */
    expect(block(sideways)).toMatchObject({ left: '75%', top: '20%', scale: '0.8' });
  });

  it('turns it round for a player with the buttons on the left', () => {
    const view = mount();
    view.overlay.placement.forGame('design.apply', design({ 'host.controller': maker }));
    view.overlay.setTouchSide('left');
    expect(block(view).left).toBe('75%');
  });

  it('never gives it to the game', () => {
    const { overlay } = mount();
    const sent = overlay.placement.forGame('design.apply', design({ 'host.controller': maker, 'hero.hearts': 5 }));
    expect(sent.doc).toEqual({ schemaVersion: 1, globals: { 'hero.hearts': 5 }, entities: {} });
    expect(sent.patches.map(({ path }) => path[1])).toEqual(['hero.hearts']);
  });
});
