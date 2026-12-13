import { expect, it, vi } from 'vitest';
import { createCounterGame } from '../test/fixtures/counter-game.js';
import { createExternalInput, type ExternalInput } from './input.js';

function adapterInput(bindings: ExternalInput['bindings']): ExternalInput {
  return { bindings, disableNativeReaders: () => () => {}, release: vi.fn() };
}

it('delivers each pointer look delta even when adjacent deltas match', () => {
  const look = vi.fn();
  const manifest = { ...createCounterGame().module.manifest, inputs: { actions: { look: 'stick' as const } } };
  const input = createExternalInput(manifest, adapterInput({ look }), undefined, () => 0);
  const frame = { playerIndex: 0, tick: 1, source: 'pointer' as const, actions: { look: { x: 5, y: 0 } } };
  input.accept(frame);
  input.accept({ ...frame, tick: 2 });
  expect(look).toHaveBeenCalledTimes(2);
  expect(look).toHaveBeenLastCalledWith({ x: 5, y: 0 }, 0);
});

it('delivers numeric scalar values for digital and analog input', () => {
  const throttle = vi.fn();
  const manifest = { ...createCounterGame().module.manifest, inputs: { actions: { throttle: 'axis' as const } } };
  const input = createExternalInput(manifest, adapterInput({ throttle }), undefined, () => 0);

  input.accept({ playerIndex: 0, tick: 1, source: 'keyboard', actions: { throttle: true } });
  input.accept({ playerIndex: 0, tick: 2, source: 'gamepad', actions: { throttle: 0.65 } });
  input.accept({ playerIndex: 0, tick: 3, source: 'keyboard', actions: {} });

  expect(throttle.mock.calls).toEqual([
    [1, 0],
    [0.65, 0],
    [0, 0],
  ]);
});

it('only dispatches action values supplied by the frame itself', () => {
  const binding = vi.fn();
  const manifest = { ...createCounterGame().module.manifest, inputs: { actions: { toString: 'button' as const } } };
  const input = createExternalInput(manifest, adapterInput({ toString: binding }), undefined, () => 0);

  input.accept({ playerIndex: 0, tick: 1, source: 'keyboard', actions: {} });
  input.accept({ playerIndex: 0, tick: 2, source: 'keyboard', actions: { toString: true } });
  input.accept({ playerIndex: 0, tick: 3, source: 'keyboard', actions: {} });

  expect(binding.mock.calls).toEqual([
    [true, 0],
    [false, 0],
  ]);
});

it('releases engine input even when ending a menu resume press fails', () => {
  const start = vi.fn<ExternalInput['bindings'][string]>((held) => {
    if (held === false) throw new Error('Start release failed');
  });
  const manifest = { ...createCounterGame().module.manifest, inputs: { actions: { start: 'button' as const } } };
  const adapter = { ...adapterInput({ start }), pauseAction: 'start' };
  const input = createExternalInput(manifest, adapter, vi.fn(), () => 0);

  input.menuResume();

  expect(() => input.release()).toThrow('Start release failed');
  expect(adapter.release).toHaveBeenCalledOnce();
  expect(() => input.release()).not.toThrow();
  expect(start.mock.calls).toEqual([
    [true, 0],
    [false, 0],
  ]);
});

it('requires explicit action declarations and matching bindings', () => {
  const manifest = { ...createCounterGame().module.manifest, inputs: { actions: { toString: 'button' as const } } };
  const empty = { ...manifest, inputs: { actions: {} } };

  expect(() => createExternalInput(manifest, adapterInput({}), undefined, () => 0)).toThrow(
    'Missing external input binding for toString',
  );
  expect(() => createExternalInput(empty, adapterInput({ toString: vi.fn() }), undefined, () => 0)).toThrow(
    'Undeclared external input binding toString',
  );
});
