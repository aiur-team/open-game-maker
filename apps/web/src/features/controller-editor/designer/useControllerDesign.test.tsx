import type { ControllerLayout, GameManifest } from '@ogm/contracts/browser';
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { CUSTOM, layoutFromDesign } from './design-layout';
import { addPreset, editControl, EMPTY_DESIGN } from './design-model';
import { useControllerDesign } from './useControllerDesign';

const frame = { width: 390, height: 844 };
const inputs: GameManifest['inputs'] = {
  actions: { move: 'stick', block: 'button' },
  controls: {
    gameplay: {
      layout: 'stick',
      stick: 'move',
      buttons: [{ action: 'block', icon: 'block', label: 'Block', behavior: 'hold' }],
    },
  },
};
const other: GameManifest['inputs'] = {
  actions: { steer: 'stick', fire: 'button', boost: 'button' },
  controls: {
    gameplay: {
      layout: 'stick',
      stick: 'steer',
      buttons: [
        { action: 'fire', icon: 'attack', label: 'Fire', behavior: 'tap' },
        { action: 'boost', icon: 'run', label: 'Boost', behavior: 'hold' },
      ],
    },
  },
};

function mount(value: ControllerLayout | undefined, loadControls = vi.fn(async () => other)) {
  const onChange = vi.fn();
  const hook = renderHook(() =>
    useControllerDesign({ inputs, gameId: 'g-here', value, onChange, frame, loadControls }),
  );
  return { hook, onChange, loadControls };
}

it('opens on this game with its own controls and their actions when nothing is saved', () => {
  const { hook } = mount(undefined);
  expect(hook.result.current.source).toBe('g-here');
  expect(hook.result.current.seed.controls.map((control) => [control.type, control.action])).toEqual([
    ['stick', 'move'],
    ['button', 'block'],
  ]);
});

it('opens a saved design as it was left, with Edit on what it was made from', () => {
  let saved = addPreset(EMPTY_DESIGN, 'single', 0.3, 0.3, frame);
  saved = editControl(saved, saved.controls[0]!.id, { action: 'block' });
  const { hook } = mount(layoutFromDesign(saved, 'g-other', inputs));
  expect(hook.result.current.source).toBe('g-other');
  expect(hook.result.current.seed).toEqual(saved);
});

it('starts Custom empty and saves it; picking this game again goes back to its own controls', async () => {
  const { hook, onChange } = mount(undefined);
  await act(() => hook.result.current.choose(CUSTOM, 'Custom'));
  expect(hook.result.current.seed).toEqual(EMPTY_DESIGN);
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ set: { layout: 'tap', buttons: [] } }));
  await act(() => hook.result.current.choose('g-here', 'This game'));
  expect(onChange).toHaveBeenLastCalledWith(undefined);
  expect(hook.result.current.seed.controls).toHaveLength(2);
});

it("copies another game's controls without their actions, and saves the copy", async () => {
  const { hook, onChange, loadControls } = mount(undefined);
  await act(() => hook.result.current.choose('g-other', 'Other game'));
  expect(loadControls).toHaveBeenCalledWith('g-other');
  expect(hook.result.current.source).toBe('g-other');
  expect(hook.result.current.seed.controls.map((control) => control.type)).toEqual(['stick', 'button', 'button']);
  expect(hook.result.current.seed.controls.every((control) => !control.action && !control.icon)).toBe(true);
  const layout = onChange.mock.lastCall![0] as ControllerLayout;
  expect(layout.design?.source).toBe('g-other');
  expect(layout.set?.buttons).toEqual([]);
});

it('keeps what the canvas shows when the other game cannot be read', async () => {
  const { hook, onChange } = mount(
    undefined,
    vi.fn(async () => Promise.reject(new Error('404'))),
  );
  await act(() => hook.result.current.choose('g-other', 'Other game'));
  expect(hook.result.current.source).toBe('g-here');
  expect(onChange).not.toHaveBeenCalled();
});

it('applies only the newest pick: a slow copy that lands after Custom is dropped', async () => {
  let land: (value: GameManifest['inputs']) => void = () => undefined;
  const { hook, onChange } = mount(
    undefined,
    vi.fn(() => new Promise<GameManifest['inputs']>((resolve) => (land = resolve))),
  );
  let copy: Promise<void> | undefined;
  act(() => void (copy = hook.result.current.choose('g-other', 'Other game')));
  expect(hook.result.current.source).toBe('g-other');
  await act(() => hook.result.current.choose(CUSTOM, 'Custom'));
  await act(async () => {
    land(other);
    await copy;
  });
  expect(hook.result.current.source).toBe(CUSTOM);
  expect(hook.result.current.seed).toEqual(EMPTY_DESIGN);
  expect((onChange.mock.lastCall![0] as ControllerLayout).design?.source).toBe(CUSTOM);
});

it('opens a layout saved elsewhere, and its own saves never reopen the canvas', async () => {
  const onChange = vi.fn();
  const hook = renderHook(
    ({ value }: { value: ControllerLayout | undefined }) =>
      useControllerDesign({ inputs, gameId: 'g-here', value, onChange, frame }),
    { initialProps: { value: undefined as ControllerLayout | undefined } },
  );
  const key = hook.result.current.seedKey;
  act(() => hook.result.current.save(addPreset(EMPTY_DESIGN, 'single', 0.5, 0.5, frame)));
  hook.rerender({ value: onChange.mock.lastCall![0] as ControllerLayout });
  expect(hook.result.current.seedKey).toBe(key);
  const elsewhere = layoutFromDesign(addPreset(EMPTY_DESIGN, 'diamond', 0.5, 0.5, frame), CUSTOM, inputs);
  hook.rerender({ value: elsewhere });
  expect(hook.result.current.seedKey).not.toBe(key);
  expect(hook.result.current.source).toBe(CUSTOM);
  expect(hook.result.current.seed.controls).toHaveLength(4);
});
