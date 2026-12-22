import { expect, it, vi } from 'vitest';

import { trackLoveControls } from './controls.js';

const pointer = { position: 'position', primary: 'primary', secondary: 'secondary', drag: 'drag', zoom: 'zoom' };
const menuPointer = { ...pointer, position: 'menuPosition' };
const sets = {
  gameplay: { layout: 'tap' as const, kind: 'pointer' as const, buttons: [], pointer },
  map: { layout: 'tap' as const, kind: 'pointer' as const, buttons: [], pointer: menuPointer },
  menu: { layout: 'tap' as const, buttons: [] },
  walk: { layout: 'stick' as const, stick: 'move', touchEvents: true, buttons: [] },
};

function fixture() {
  const set = vi.fn();
  const controls = { set, glyph: vi.fn() };
  const love = trackLoveControls(sets);
  const dispose = love.attach(controls);
  return { set, controls, love, dispose };
}

it('gives the text field trusted taps and restores the latest complete pointer layout', () => {
  const { set, controls, love, dispose } = fixture();
  expect(love.pointer()).toBe(pointer);
  love.setTextInputActive(true);
  love.setTextInputActive(true);
  const badges = { use: 3 };
  const disabled = { jump: true };
  controls.set({ layout: 'map', badges, disabled });
  badges.use = 4;
  disabled.jump = false;
  expect(set.mock.calls).toEqual([[{ layout: 'none' }]]);
  expect(love.pointer()).toBeUndefined();
  love.setTextInputActive(false);
  expect(set.mock.calls).toEqual([
    [{ layout: 'none' }],
    [{ layout: 'map', badges: { use: 3 }, disabled: { jump: true } }],
  ]);
  expect(love.pointer()).toBe(menuPointer);
  dispose();
});

it('retains non-pointer controls and yields any later pointer layout while text is active', () => {
  const { set, controls, love, dispose } = fixture();
  controls.set({ layout: 'menu' });
  love.setTextInputActive(true);
  expect(set.mock.calls).toEqual([[{ layout: 'menu' }]]);
  controls.set({ layout: 'gameplay' });
  controls.set({ layout: 'menu', badges: { confirm: 2 } });
  expect(love.pointer()).toBeUndefined();
  love.setTextInputActive(false);
  expect(set.mock.calls).toEqual([
    [{ layout: 'menu' }],
    [{ layout: 'none' }],
    [{ layout: 'menu', badges: { confirm: 2 } }],
  ]);
  controls.set({ layout: 'map' });
  expect(love.pointer()).toBe(menuPointer);
  expect(set).toHaveBeenLastCalledWith({ layout: 'map' });
  dispose();
});

it('yields a stick layout whose touches the host forwards, so the text field gets trusted taps', () => {
  const { set, controls, love, dispose } = fixture();
  controls.set({ layout: 'walk' });
  love.setTextInputActive(true);
  love.setTextInputActive(false);
  expect(set.mock.calls).toEqual([[{ layout: 'walk' }], [{ layout: 'none' }], [{ layout: 'walk' }]]);
  expect(love.pointer()).toBeUndefined();
  dispose();
});

it('restores controls on disposal even if the game left its text request open', () => {
  const { set, controls, love, dispose } = fixture();
  love.setTextInputActive(true);
  controls.set({ layout: 'map', disabled: { use: true } });
  dispose();
  love.setTextInputActive(false);
  expect(controls.set).toBe(set);
  expect(set.mock.calls).toEqual([[{ layout: 'none' }], [{ layout: 'map', disabled: { use: true } }]]);
});
