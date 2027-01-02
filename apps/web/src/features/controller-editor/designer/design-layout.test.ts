import { TouchOverlay } from '@gm/host';
import { readControllerLayout, type GameManifest } from '@ogm/contracts/browser';
import { afterEach, expect, it, vi } from 'vitest';

import {
  CUSTOM,
  designerFits,
  hasDrawnControls,
  designFromDrawn,
  designFromHost,
  layoutFromDesign,
  playingControls,
  savedDesign,
  seatDesign,
} from './design-layout';
import { addPreset, canBecome, canBecomeDpad, editControl, EMPTY_DESIGN, type Design } from './design-model';

/* Core #3402: the design the player builds saves as a layout the host plays, and opens again as it was left. */

afterEach(() => document.body.replaceChildren());

const phone = { width: 390, height: 844 };
const inputs: GameManifest['inputs'] = {
  actions: { move: 'stick', aim: 'stick', attack: 'button', block: 'button', heal: 'button' },
  icons: { heal: 'heart' },
  controls: {
    gameplay: {
      layout: 'two-stick',
      stick: 'move',
      secondStick: 'aim',
      secondStickMode: 'floating',
      secondStickTap: 'attack',
      buttons: [
        { action: 'block', icon: 'block', label: 'Shield', behavior: 'hold', dragStick: 'aim' },
        { action: 'heal', icon: 'heart', label: 'Drink', behavior: 'tap' },
      ],
    },
  },
};

/** A move stick, a floating aim stick with its area, a Block button with no icon, and one button with no action. */
function sampleDesign(): Design {
  let design = addPreset(EMPTY_DESIGN, 'single', 0.2, 0.8, phone);
  design = addPreset(design, 'single', 0.8, 0.7, phone);
  design = addPreset(design, 'single', 0.25, 0.3, phone);
  design = addPreset(design, 'single', 0.6, 0.5, phone);
  const [move, aim, block] = design.controls;
  design = editControl(design, move!.id, { type: 'stick', action: 'move' });
  design = editControl(design, aim!.id, {
    type: 'stick',
    action: 'aim',
    float: true,
    zone: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
  });
  return editControl(design, block!.id, { action: 'block', size: 120 });
}

it('saves the controls that have an action as a set the host reads, pinned where they were placed', () => {
  const design = sampleDesign();
  const layout = layoutFromDesign(design, CUSTOM, inputs, 'portrait');
  expect(readControllerLayout(layout)).toEqual(layout);
  expect(playingControls(design, inputs).buttons.map((control) => control.action)).toEqual(['block']);
  expect(layout.set).toEqual({
    layout: 'two-stick',
    stick: 'move',
    stickMode: 'fixed',
    secondStick: 'aim',
    secondStickMode: 'floating',
    secondStickTap: 'attack',
    buttons: [{ action: 'block', icon: 'block', label: 'Shield', behavior: 'hold', dragStick: 'aim' }],
  });
  expect(layout.portrait).toEqual({
    'stick:move': { x: 0.2, y: 0.8, size: 1, icon: 'none' },
    'stick:aim': { x: 0.8, y: 0.7, size: 1, icon: 'none', zone: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } },
    /* 120% of the designer's 56px button, against the host's 64px first slot. */
    'button:block': { x: 0.25, y: 0.3, size: 1.05, icon: 'none' },
  });
  expect(layout.landscape).toEqual({});
});

it('keeps a move in the screen shape it was made in: the other shape keeps its places, size and icon follow', () => {
  const previous = layoutFromDesign(sampleDesign(), CUSTOM, inputs, 'landscape');
  const moved = editControl(sampleDesign(), sampleDesign().controls[2]!.id, { x: 0.4, y: 0.6, icon: 'heart' });
  const layout = layoutFromDesign(moved, CUSTOM, inputs, 'portrait', previous);
  expect(layout.portrait!['button:block']).toMatchObject({ x: 0.4, y: 0.6, icon: 'heart' });
  expect(layout.landscape!['button:block']).toEqual({ x: 0.25, y: 0.3, size: 1.05, icon: 'heart' });
  expect(layout.landscape!['stick:aim']).toEqual(previous.landscape!['stick:aim']);
  /* A shape never edited keeps the host's own places. */
  expect(layoutFromDesign(moved, CUSTOM, inputs, 'portrait').landscape).toEqual({});
});

it('keeps a control in its other-shape place when its action changes', () => {
  const previous = layoutFromDesign(sampleDesign(), CUSTOM, inputs, 'landscape');
  const block = sampleDesign().controls[2]!;
  const layout = layoutFromDesign(
    editControl(sampleDesign(), block.id, { action: 'heal' }),
    CUSTOM,
    inputs,
    'portrait',
    previous,
  );
  expect(layout.landscape!['button:heal']).toMatchObject({ x: 0.25, y: 0.3 });
});

it("seats a saved design on this shape's places: its own floating area only, a set's blank members moved with it", () => {
  let design = addPreset(EMPTY_DESIGN, 'diamond', 0.5, 0.5, phone);
  const [lead] = design.controls;
  design = editControl(design, lead!.id, { action: 'block' });
  design = addPreset(design, 'single', 0.8, 0.7, phone);
  design = editControl(design, design.controls[4]!.id, {
    type: 'stick',
    action: 'aim',
    float: true,
    zone: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
  });
  const layout = layoutFromDesign(design, CUSTOM, inputs, 'portrait');
  layout.landscape = {
    'button:block': { ...layout.portrait!['button:block']!, x: lead!.x + 0.1, y: lead!.y },
    'stick:aim': { x: 0.3, y: 0.3, size: 1, icon: 'none' },
  };
  const seated = seatDesign(design, layout, inputs, { width: 844, height: 390 });
  expect(seated.controls[1]!.x).toBeCloseTo(design.controls[1]!.x + 0.1);
  expect(seated.groups[0]!.x).toBeCloseTo(design.groups[0]!.x + 0.1);
  expect(seated.controls[4]).toMatchObject({ x: 0.3, y: 0.3, float: true });
  expect(seated.controls[4]!.zone).toBeUndefined();
});

it('opens a saved layout as it was left, controls without an action included', () => {
  const design = sampleDesign();
  expect(savedDesign(layoutFromDesign(design, 'g-other', inputs, 'portrait'))).toEqual({ design, source: 'g-other' });
  expect(savedDesign({ version: 1 })).toBeUndefined();
});

it('saves an empty Custom design as a set with no controls', () => {
  const layout = layoutFromDesign(EMPTY_DESIGN, CUSTOM, inputs, 'portrait');
  expect(layout.set).toEqual({ layout: 'tap', buttons: [] });
  expect(readControllerLayout(layout)).toEqual(layout);
});

it('copies drawn controls as fractions of the screen, without actions or icons when copying another game', () => {
  const drawn = [
    {
      type: 'stick' as const,
      action: 'move',
      x: 78,
      y: 760,
      width: 100,
      zone: { left: 0, top: 422, width: 195, height: 422 },
    },
    { type: 'button' as const, action: 'block', icon: 'block', x: 312, y: 760, width: 64 },
  ];
  const copied = designFromDrawn(drawn, phone, false);
  expect(copied.controls).toEqual([
    {
      id: 'c1',
      type: 'stick',
      size: 100,
      x: 0.2,
      y: 760 / 844,
      float: true,
      zone: { x: 0, y: 0.5, width: 0.5, height: 0.5 },
    },
    { id: 'c2', type: 'button', size: 115, x: 0.8, y: 760 / 844 },
  ]);
  const own = designFromDrawn(drawn, phone, true);
  expect(own.controls[1]).toMatchObject({ action: 'block', icon: 'block' });
});

it('plays back: the host draws a saved button where it was placed, blank, and its press reaches the game', () => {
  const layer = document.createElement('div');
  Object.defineProperty(layer, 'clientWidth', { value: phone.width });
  Object.defineProperty(layer, 'clientHeight', { value: phone.height });
  document.body.append(layer);
  const onFrame = vi.fn();
  const overlay = new TouchOverlay({
    layer,
    inputs,
    touch: 'two-stick',
    playerIndex: 0,
    onFrame,
    coarsePointer: () => true,
  });
  overlay.setOnScreenControls('show');
  overlay.setControllerLayout(layoutFromDesign(sampleDesign(), CUSTOM, inputs, 'portrait'));
  const block = layer.querySelector<HTMLElement>('[data-action="block"]')!;
  expect([block.style.left, block.style.top, block.style.getPropertyPriority('left')]).toEqual([
    '25%',
    '30%',
    'important',
  ]);
  expect(block.querySelector('[data-icon]')!.innerHTML).toBe('');
  expect(layer.querySelector('[data-action="heal"]')).toBeNull();
  const zone = layer.querySelector<HTMLElement>('[data-ogm-stick-zone="aim"]')!;
  expect([zone.style.left, zone.style.top]).toEqual(['50%', '50%']);
  block.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, bubbles: true }));
  expect(onFrame).toHaveBeenLastCalledWith(
    expect.objectContaining({ actions: expect.objectContaining({ block: true }) }),
  );
  overlay.dispose();
});

it("starts from the controls play draws: two sticks for a two-stick game, buttons on the player's side", () => {
  const twin: GameManifest['inputs'] = { actions: { move: 'stick', aim: 'stick', jump: 'button' } };
  expect(designFromHost(twin, undefined, phone, true).controls.map((control) => control.type)).toEqual([
    'stick',
    'stick',
    'button',
  ]);
  const side = vi.spyOn(TouchOverlay.prototype, 'setTouchSide');
  designFromHost(twin, undefined, phone, true, 'left');
  expect(side).toHaveBeenCalledWith('left');
  side.mockRestore();
});

it("keeps a game's D-pad through the designer, at its own size, and never beside a second stick", () => {
  const dpad: GameManifest['inputs'] = {
    actions: { move: 'stick', aim: 'stick' },
    controls: { gameplay: { layout: 'dpad', stick: 'move', buttons: [] } },
  };
  expect(designerFits(dpad)).toBe(true);
  const [pad] = designFromHost(dpad, undefined, phone, true).controls;
  expect(pad).toMatchObject({ type: 'stick', dpad: true, action: 'move' });
  const drawn = { type: 'stick' as const, action: 'move', dpad: true, x: 96, y: 700, width: 144 };
  const design = designFromDrawn([drawn], phone, true);
  expect(design.controls[0]!.size).toBe(100);
  const layout = layoutFromDesign(design, 'custom', dpad, 'portrait');
  expect(layout.set).toEqual({ layout: 'dpad', stick: 'move', buttons: [] });
  expect(readControllerLayout(JSON.parse(JSON.stringify(layout)))).toEqual(layout);
  expect(canBecomeDpad(design, 'c1')).toBe(true);
  const more = addPreset(design, 'single', 0.5, 0.5, phone);
  expect(canBecome(more, 'c2', 'stick')).toBe(false);
  expect(canBecomeDpad(more, 'c2')).toBe(false);
});

it('leaves pointer games to their own touch input', () => {
  expect(designerFits(inputs)).toBe(true);
  expect(designerFits({ actions: { move: 'stick' } })).toBe(true);
  const pointer = {
    actions: { tap: 'button' },
    controls: { gameplay: { layout: 'tap', kind: 'pointer', buttons: [] } },
  } as unknown as GameManifest['inputs'];
  expect(designerFits(pointer)).toBe(false);
});

it('starts a design on a sideways screen from the upright set, which the saved layout replaces for both', () => {
  const size = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(844);
  const { gameplay } = inputs.controls!;
  const controls = { gameplay: { ...gameplay!, landscape: 'low' }, low: { layout: 'tap' as const, buttons: [] } };
  const wide = { width: 844, height: 390 };
  const design = designFromHost({ ...inputs, controls }, undefined, wide, true);
  expect(design.controls.map((control) => control.action)).toEqual(['move', 'aim', 'block', 'heal']);
  size.mockRestore();
});

it('knows whether play shows a stick or a button', () => {
  const { actions, controls } = inputs;
  expect(hasDrawnControls(inputs)).toBe(true);
  expect(hasDrawnControls({ actions: { move: 'stick' } })).toBe(true);
  expect(hasDrawnControls({ actions: {} })).toBe(false);
  expect(hasDrawnControls({ actions, controls: { menu: controls!.gameplay! } })).toBe(false);
  const noButtons = { ...controls!.gameplay!, buttons: [] };
  expect(hasDrawnControls({ actions, controls: { gameplay: noButtons } })).toBe(true);
  expect(hasDrawnControls({ actions, controls: { gameplay: { ...noButtons, layout: 'tap' } } })).toBe(false);
});
