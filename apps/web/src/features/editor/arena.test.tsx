import { TEXT_ENTRY_CLOSED_EVENT } from '@gm/host';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BRIDGE_MAX_BYTES } from '@ogm/contracts/browser';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { FocusZone, initFocus } from '../../lib/input';
import * as gamepad from '../../lib/input/gamepad';
import * as notify from '../../lib/notify/slice';
import { ArenaPanel, ArenaSurface, useArena } from './arena';
import { DevPanelHost } from './DevPanelHost';
import type { GameFrameController } from './frame';

afterEach(cleanup);

it('places projected enemies, plays and resets the unchanged authored layout, then removes one', async () => {
  const send = vi.fn();
  const setMode = vi.fn();
  const setPlaying = vi.fn();
  const frame = {
    editorArena: send,
    setMode,
    project: vi.fn().mockResolvedValue([12, 0, -4]),
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', setPlaying);
    return (
      <>
        <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime', data: { hp: 17 } }]} />
        <ArenaSurface arena={arena} />
      </>
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  const surface = screen.getByLabelText('Arena placement');
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 20, width: 100, height: 200 } as DOMRect);
  fireEvent.pointerUp(surface, { button: 0, clientX: 35, clientY: 120 });
  expect(frame.project).not.toHaveBeenCalled();
  fireEvent.click(surface, { clientX: 35, clientY: 120 });
  await waitFor(() => expect(frame.project).toHaveBeenCalledWith(0.25, 0.5, 'slime'));
  await screen.findByRole('button', { name: 'Remove Slime (12, 0, -4)' });
  const received = send.mock.lastCall![0].layout;
  const layout = structuredClone(received);
  expect(layout).toEqual([{ id: expect.any(String), enemy: 'slime', position: [12, 0, -4], data: { hp: 17 } }]);
  received[0].position[0] = 999;
  received[0].data.hp = 999;
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(send).toHaveBeenLastCalledWith({ phase: 'play', layout });
  expect(setMode).toHaveBeenLastCalledWith('play');
  send.mock.lastCall![0].layout[0].position[0] = 123;
  send.mock.lastCall![0].layout[0].data.hp = 123;
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  expect(send).toHaveBeenLastCalledWith({ phase: 'reset', layout });
  expect(setMode).toHaveBeenLastCalledWith('edit');
  expect(setPlaying).toHaveBeenLastCalledWith(false);
  fireEvent.click(screen.getByRole('button', { name: 'Remove Slime (12, 0, -4)' }));
  expect(send).toHaveBeenLastCalledWith({ phase: 'edit', layout: [] });
});

it('opens the Arena, places enemies and starts play using the controller, including after a collapse', async () => {
  const frame = {
    editorArena: vi.fn(),
    setMode: vi.fn(),
    project: vi.fn(async (x: number, y: number) => [x, 0, y]),
  } as unknown as GameFrameController;
  const doc = { schemaVersion: 1 as const, globals: {}, entities: {} };
  function Harness({ menuOpen = false }: { menuOpen?: boolean }) {
    const arena = useArena(frame, 'game', vi.fn(), menuOpen);
    return (
      <>
        {menuOpen ? <button>Close menu</button> : null}
        <DevPanelHost
          panels={[{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }]}
          controls={[]}
          doc={doc}
          shipped={doc}
          selectedIds={[]}
          readOnly={false}
          onCommand={vi.fn()}
          onAction={vi.fn()}
          onRevert={vi.fn()}
          onSave={vi.fn()}
          arena={arena}
        />
        <FocusZone id="editor-tools-test">
          <div />
        </FocusZone>
        {arena.selected && !arena.playing ? <ArenaSurface arena={arena} /> : null}
      </>
    );
  }
  let nextFrame!: FrameRequestCallback;
  const pad = {
    id: '',
    index: 0,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
  };
  const previousGamepads = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => ((nextFrame = callback), 1));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  initFocus();
  const stop = gamepad.startGamepadPoller();
  let time = 0;
  const poll = () => act(() => nextFrame((time += 16)));
  const press = (button: number) => {
    pad.buttons[button] = { pressed: true, value: 1 };
    poll();
    pad.buttons[button] = { pressed: false, value: 0 };
    poll();
  };
  const position = (element: HTMLElement, left: number, top: number) => {
    Object.defineProperties(element, {
      offsetLeft: { value: left },
      offsetTop: { value: top },
      offsetWidth: { value: 20 },
      offsetHeight: { value: 20 },
    });
  };
  try {
    const view = render(<Harness menuOpen />);
    const menu = screen.getByRole('button', { name: 'Close menu' });
    menu.focus();
    press(15);
    expect(menu).toHaveFocus();
    view.rerender(<Harness />);
    const pick = screen.getByRole('button', { name: 'Arena' });
    position(pick, 0, 0);
    press(15);
    expect(pick).toHaveFocus();
    press(0);
    const slime = screen.getByRole('button', { name: 'Slime' });
    position(slime, 100, 0);
    press(15);
    expect(slime).toHaveFocus();
    press(0);

    const collapse = screen.getByRole('button', { name: 'Collapse panel' });
    collapse.focus();
    fireEvent.click(collapse);
    press(5);
    expect(view.container.querySelector('[data-focus-zone="editor-tools-test"]')).toHaveFocus();
    press(5);
    expect(pick).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }));
    press(15);
    expect(slime).toHaveFocus();
    press(0);

    const surface = screen.getByLabelText('Arena placement');
    press(5);
    press(5);
    expect(surface).toHaveFocus();
    press(15);
    press(0);
    await waitFor(() => expect(frame.project).toHaveBeenCalledWith(0.55, 0.5, 'slime'));

    press(13);
    press(0);
    await waitFor(() => expect(frame.project).toHaveBeenCalledWith(0.55, 0.55, 'slime'));
    const play = screen.getByRole('button', { name: 'Play' });
    position(play, 100, 50);
    for (const button of screen.getAllByRole('button', { name: /Remove Slime|^Reset$/ })) position(button, 100, 100);
    press(5);
    expect(slime).toHaveFocus();
    press(13);
    expect(play).toHaveFocus();
    press(0);
    expect(frame.setMode).toHaveBeenLastCalledWith('play');
  } finally {
    stop();
    vi.unstubAllGlobals();
    if (previousGamepads) Object.defineProperty(navigator, 'getGamepads', previousGamepads);
    else Reflect.deleteProperty(navigator, 'getGamepads');
  }
});

it.each([true, false])(
  'requires a fresh Arena reset chord after text entry (polled while open: %s)',
  (pollWhileOpen) => {
    const send = vi.fn();
    const setMode = vi.fn();
    const frame = { editorArena: send, setMode } as unknown as GameFrameController;
    function Harness() {
      const arena = useArena(frame, 'game', vi.fn());
      return <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
    }
    let nextFrame!: FrameRequestCallback;
    const pad = {
      id: '',
      index: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
    };
    const previousGamepads = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => ((nextFrame = callback), 1));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const stop = gamepad.startGamepadPoller();
    const observed = vi.fn();
    const unsubscribe = gamepad.onFrame(observed);
    const poll = (time: number) => act(() => nextFrame(time));
    try {
      render(<Harness />);
      fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
      pad.buttons[9] = { pressed: true, value: 1 };
      poll(0);
      expect(send).toHaveBeenLastCalledWith({ phase: 'play', layout: [] });
      expect(observed.mock.lastCall![0].buttons[9].pressed).toBe(true);

      pad.buttons[8] = { pressed: true, value: 1 };
      poll(100);
      poll(900);
      expect(send).toHaveBeenLastCalledWith({ phase: 'play', layout: [] });

      const textEntry = document.createElement('dialog');
      textEntry.dataset.gmTextEntry = '';
      textEntry.open = true;
      document.body.append(textEntry);
      try {
        if (pollWhileOpen) poll(1_100);
        expect(send).toHaveBeenLastCalledWith({ phase: 'play', layout: [] });
      } finally {
        textEntry.remove();
        document.dispatchEvent(new Event(TEXT_ENTRY_CLOSED_EVENT));
      }
      poll(2_200);
      expect(send).toHaveBeenLastCalledWith({ phase: 'play', layout: [] });

      pad.buttons[9] = { pressed: false, value: 0 };
      poll(2_300);
      pad.buttons[9] = { pressed: true, value: 1 };
      poll(2_400);
      poll(3_300);
      expect(send).toHaveBeenLastCalledWith({ phase: 'play', layout: [] });
      poll(3_400);
      expect(send).toHaveBeenLastCalledWith({ phase: 'reset', layout: [] });
      expect(setMode).toHaveBeenLastCalledWith('edit');
      expect(screen.getByRole('button', { name: 'Reset' })).toHaveFocus();
    } finally {
      unsubscribe();
      stop();
      vi.unstubAllGlobals();
      if (previousGamepads) Object.defineProperty(navigator, 'getGamepads', previousGamepads);
      else Reflect.deleteProperty(navigator, 'getGamepads');
    }
  },
);

it('waits for a selected position to project before starting play', async () => {
  let resolve!: (position: [number, number, number]) => void;
  const send = vi.fn();
  const frame = {
    editorArena: send,
    setMode: vi.fn(),
    project: () =>
      new Promise((done) => {
        resolve = done;
      }),
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    return (
      <>
        <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />
        <ArenaSurface arena={arena} />
      </>
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByLabelText('Arena placement'));
  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
  await act(async () => resolve([1, 2, 3]));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(send).toHaveBeenLastCalledWith({
    phase: 'play',
    layout: [expect.objectContaining({ enemy: 'slime', position: [1, 2, 3] })],
  });
});

it('rejects an oversized placement before updating the game or authored layout', async () => {
  const send = vi.fn();
  const placement = { id: 'x'.repeat(36), enemy: 'slime', position: [1, 0, 1], data: '' };
  const envelope = {
    v: 1,
    id: 'x'.repeat(64),
    t: 'editor.arena',
    payload: { phase: 'reset', layout: [placement], operationId: 'x'.repeat(64) },
  };
  const data = 'x'.repeat(BRIDGE_MAX_BYTES - JSON.stringify(envelope).length + 1);
  expect(
    JSON.stringify({ ...envelope, payload: { phase: 'reset', layout: [{ ...placement, data }] } }).length,
  ).toBeLessThanOrEqual(BRIDGE_MAX_BYTES);
  const frame = {
    editorArena: send,
    setMode: vi.fn(),
    project: vi.fn().mockResolvedValue([1, 0, 1]),
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    return (
      <>
        <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime', data }]} />
        <ArenaSurface arena={arena} />
      </>
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByLabelText('Arena placement'));
  expect(await screen.findByRole('alert')).toHaveTextContent('The arena is full');
  expect(send).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: /Remove Slime/ })).not.toBeInTheDocument();
});

it.each([false, true])('reports a failed projection and permits another attempt (rejected: %s)', async (rejected) => {
  const project = vi.fn().mockResolvedValue(null);
  if (rejected) project.mockRejectedValue(new Error('timeout'));
  const frame = {
    editorArena: vi.fn(),
    setMode: vi.fn(),
    project,
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    return (
      <>
        <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />
        <ArenaSurface arena={arena} />
      </>
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByLabelText('Arena placement'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not place the enemy');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
});

it('finishes a pending placement before closing the arena', async () => {
  let resolve!: (position: [number, number, number]) => void;
  let close!: () => void;
  const send = vi.fn();
  const frame = {
    editorArena: send,
    setMode: vi.fn(),
    project: () =>
      new Promise((done) => {
        resolve = done;
      }),
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    close = arena.close;
    return (
      <>
        <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />
        <ArenaSurface arena={arena} />
      </>
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByLabelText('Arena placement'));
  act(() => close());
  await act(async () => resolve([3, 0, 8]));
  expect(send).toHaveBeenLastCalledWith({
    phase: 'close',
    layout: [expect.objectContaining({ enemy: 'slime', position: [3, 0, 8] })],
  });
});

it('notifies when a pending projection fails after the arena is closed', async () => {
  let reject!: (error: Error) => void;
  let close!: () => void;
  const toast = vi.spyOn(notify, 'pushToast').mockImplementation(() => undefined);
  const frame = {
    editorArena: vi.fn(),
    setMode: vi.fn(),
    project: () => new Promise((_resolve, fail) => (reject = fail)),
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    close = arena.close;
    return (
      <>
        <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />
        <ArenaSurface arena={arena} />
      </>
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByLabelText('Arena placement'));
  act(() => close());
  await act(async () => reject(new Error('projection failed')));
  expect(toast).toHaveBeenCalledWith('Could not place the enemy. Try again.');
  toast.mockRestore();
});

it('keeps the arena open when a retained placement is removed before a pending close finishes', async () => {
  let resolve!: (position: [number, number, number]) => void;
  let close!: () => void;
  const send = vi.fn();
  const frame = {
    editorArena: send,
    setMode: vi.fn(),
    project: vi
      .fn()
      .mockResolvedValueOnce([1, 0, 2])
      .mockImplementationOnce(() => new Promise((done) => (resolve = done))),
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    close = arena.close;
    return (
      <>
        <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />
        <ArenaSurface arena={arena} />
      </>
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByLabelText('Arena placement'));
  await screen.findByRole('button', { name: 'Remove Slime (1, 0, 2)' });
  fireEvent.click(screen.getByLabelText('Arena placement'));
  act(() => close());
  fireEvent.click(screen.getByRole('button', { name: 'Remove Slime (1, 0, 2)' }));
  await act(async () => resolve([3, 0, 8]));
  expect(send).toHaveBeenLastCalledWith({
    phase: 'edit',
    layout: [expect.objectContaining({ enemy: 'slime', position: [3, 0, 8] })],
  });
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(send).toHaveBeenLastCalledWith({
    phase: 'play',
    layout: [expect.objectContaining({ enemy: 'slime', position: [3, 0, 8] })],
  });
});

it('enters and closes arena editing when removing a retained placement without a palette selection', async () => {
  let close!: () => void;
  const send = vi.fn();
  const setMode = vi.fn();
  const setPlaying = vi.fn();
  const frame = {
    editorArena: send,
    setMode,
    project: vi.fn().mockResolvedValue([3, 0, 8]),
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', setPlaying);
    close = arena.close;
    return (
      <>
        <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />
        <ArenaSurface arena={arena} />
      </>
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByLabelText('Arena placement'));
  await screen.findByRole('button', { name: 'Remove Slime (3, 0, 8)' });
  act(() => close());
  setMode.mockClear();
  setPlaying.mockClear();
  send.mockClear();

  fireEvent.click(screen.getByRole('button', { name: 'Remove Slime (3, 0, 8)' }));
  expect(setMode).toHaveBeenCalledWith('edit');
  expect(setPlaying).toHaveBeenCalledWith(false);
  expect(send).toHaveBeenLastCalledWith({ phase: 'edit', layout: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(send).toHaveBeenLastCalledWith({ phase: 'play', layout: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  act(() => close());
  expect(send).toHaveBeenLastCalledWith({ phase: 'close', layout: [] });
});

it('switches the app gamepad between arena play and editor or pause controls', () => {
  const setPlayMode = vi.spyOn(gamepad, 'setPlayMode');
  const frame = { editorArena: vi.fn(), setMode: vi.fn() } as unknown as GameFrameController;
  function Harness({ menuOpen }: { menuOpen: boolean }) {
    const arena = useArena(frame, 'game', vi.fn(), menuOpen);
    return <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  const view = render(<Harness menuOpen={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(setPlayMode).toHaveBeenLastCalledWith(true);
  view.rerender(<Harness menuOpen />);
  expect(setPlayMode).toHaveBeenLastCalledWith(false);
  view.rerender(<Harness menuOpen={false} />);
  expect(setPlayMode).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  expect(setPlayMode).toHaveBeenLastCalledWith(false);
  view.unmount();
  expect(setPlayMode).toHaveBeenLastCalledWith(false);
  setPlayMode.mockRestore();
});

it('restores app gamepad controls when an active arena closes or unmounts', () => {
  const setPlayMode = vi.spyOn(gamepad, 'setPlayMode');
  const frame = { editorArena: vi.fn(), setMode: vi.fn() } as unknown as GameFrameController;
  let close!: () => void;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    close = arena.close;
    return <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  const view = render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(setPlayMode).toHaveBeenLastCalledWith(true);
  act(() => close());
  expect(setPlayMode).toHaveBeenLastCalledWith(false);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(setPlayMode).toHaveBeenLastCalledWith(true);
  view.unmount();
  expect(setPlayMode).toHaveBeenLastCalledWith(false);
  setPlayMode.mockRestore();
});

it('closes a disappearing panel but retires the arena when the whole game unmounts', () => {
  vi.useFakeTimers();
  const toast = vi.spyOn(notify, 'pushToast').mockImplementation(() => undefined);
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  let sequence = 0;
  const send = vi.fn(() => `arena-${++sequence}`);
  const frame = {
    editorArena: send,
    onArenaApplied: (callback: typeof applied) => ((applied = callback), vi.fn()),
    setMode: vi.fn(),
  } as unknown as GameFrameController;
  const doc = { schemaVersion: 1 as const, globals: {}, entities: {} };
  function Harness({ showPanel }: { showPanel: boolean }) {
    const arena = useArena(frame, 'game', vi.fn());
    return showPanel ? (
      <DevPanelHost
        panels={[{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }]}
        controls={[]}
        doc={doc}
        shipped={doc}
        selectedIds={[]}
        readOnly={false}
        onCommand={vi.fn()}
        onAction={vi.fn()}
        onRevert={vi.fn()}
        onSave={vi.fn()}
        arena={arena}
      />
    ) : null;
  }
  const selectSlime = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
    fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  };
  try {
    const view = render(<Harness showPanel />);
    selectSlime();
    view.rerender(<Harness showPanel={false} />);
    expect(send).toHaveBeenLastCalledWith({ phase: 'close', layout: [] });
    act(() => applied({ phase: 'close', operationId: send.mock.results.at(-1)!.value }));

    view.rerender(<Harness showPanel />);
    selectSlime();
    view.unmount();
    act(() => vi.advanceTimersByTime(5_001));
    expect(toast).not.toHaveBeenCalled();
    expect(send).toHaveBeenLastCalledWith({ phase: 'edit', layout: [] });
  } finally {
    toast.mockRestore();
    vi.useRealTimers();
  }
});

it('recovers a failed play, ignores stale failures, and reports a failed reset without losing the layout', async () => {
  let receive!: (failure: { phase: 'edit' | 'play' | 'reset' | 'close'; operationId: string; message: string }) => void;
  let sequence = 0;
  const send = vi.fn(() => `arena-${++sequence}`);
  const setMode = vi.fn();
  const setPlaying = vi.fn();
  const frame = {
    editorArena: send,
    onArenaError: vi.fn((callback) => {
      receive = callback;
      return vi.fn();
    }),
    setMode,
    project: vi.fn().mockResolvedValue([3, 0, 8]),
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', setPlaying);
    return (
      <>
        <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />
        <ArenaSurface arena={arena} />
      </>
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByLabelText('Arena placement'));
  await screen.findByRole('button', { name: 'Remove Slime (3, 0, 8)' });
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  const firstPlay = send.mock.results.at(-1)!.value as string;
  act(() => receive({ phase: 'play', operationId: firstPlay, message: 'failed' }));
  expect(setMode).toHaveBeenLastCalledWith('edit');
  expect(setPlaying).toHaveBeenLastCalledWith(false);
  expect(screen.getByRole('alert')).toHaveTextContent('Could not start the arena');
  expect(screen.getByRole('button', { name: 'Remove Slime (3, 0, 8)' })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  const secondPlay = send.mock.results.at(-1)!.value as string;
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  setMode.mockClear();
  act(() => receive({ phase: 'play', operationId: firstPlay, message: 'late' }));
  expect(setMode).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();

  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  const reset = send.mock.results.at(-1)!.value as string;
  act(() => receive({ phase: 'play', operationId: secondPlay, message: 'late' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  act(() => receive({ phase: 'reset', operationId: reset, message: 'failed' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Could not reset the arena');
  expect(screen.getByRole('button', { name: 'Remove Slime (3, 0, 8)' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Reset' })).toBeEnabled();
});

it('reports a failed reset sent while closing a playtest and ignores it after reopening', () => {
  let receive!: (failure: { phase: 'edit' | 'play' | 'reset' | 'close'; operationId: string; message: string }) => void;
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  let close!: () => void;
  let sequence = 0;
  const send = vi.fn(() => `arena-${++sequence}`);
  const frame = {
    editorArena: send,
    onArenaError: vi.fn((callback) => {
      receive = callback;
      return vi.fn();
    }),
    onArenaApplied: (callback: typeof applied) => ((applied = callback), vi.fn()),
    setMode: vi.fn(),
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    close = arena.close;
    return <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  act(() => close());
  const reset = send.mock.results.at(-2)!.value as string;
  act(() => receive({ phase: 'reset', operationId: reset, message: 'failed' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Could not reset the arena');

  act(() => applied({ phase: 'close', operationId: send.mock.results.at(-1)!.value }));
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  act(() => receive({ phase: 'reset', operationId: reset, message: 'late' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('reports a failed explicit reset that completes after the arena closes', () => {
  let receive!: (failure: { phase: 'edit' | 'play' | 'reset' | 'close'; operationId: string; message: string }) => void;
  let close!: () => void;
  let sequence = 0;
  const send = vi.fn(() => `arena-${++sequence}`);
  const toast = vi.spyOn(notify, 'pushToast').mockImplementation(() => undefined);
  const frame = {
    editorArena: send,
    onArenaError: (callback: typeof receive) => ((receive = callback), vi.fn()),
    setMode: vi.fn(),
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    close = arena.close;
    return <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  const reset = send.mock.results.at(-1)!.value as string;
  act(() => close());
  act(() => receive({ phase: 'reset', operationId: reset, message: 'failed' }));
  expect(toast).toHaveBeenCalledWith('Could not reset the arena. Try again.');
  toast.mockRestore();
});

it('reports an earlier reset failure even after a new edit starts', () => {
  let receive!: (failure: { phase: 'edit' | 'play' | 'reset' | 'close'; operationId: string; message: string }) => void;
  let sequence = 0;
  const send = vi.fn(() => `arena-${++sequence}`);
  const frame = {
    editorArena: send,
    onArenaError: (callback: typeof receive) => ((receive = callback), vi.fn()),
    setMode: vi.fn(),
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    return <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  const reset = send.mock.results.at(-1)!.value as string;
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  act(() => receive({ phase: 'reset', operationId: reset, message: 'failed' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Could not reset the arena');
});

it('keeps a newer playtest running when an earlier reset in the same session fails', () => {
  let receive!: (failure: { phase: 'reset'; operationId: string; message: string }) => void;
  let sequence = 0;
  const send = vi.fn(() => `arena-${++sequence}`);
  const setMode = vi.fn();
  const frame = {
    editorArena: send,
    onArenaError: (callback: typeof receive) => ((receive = callback), vi.fn()),
    setMode,
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    return <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  const reset = send.mock.results.at(-1)!.value;
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  act(() => receive({ phase: 'reset', operationId: reset, message: 'failed' }));

  expect(screen.getByRole('alert')).toHaveTextContent('Could not reset the arena');
  expect(setMode).toHaveBeenLastCalledWith('play');
  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
});

it('does not stop a new playtest for a delayed reset failure from a closed session', () => {
  let receive!: (failure: { phase: 'edit' | 'play' | 'reset' | 'close'; operationId: string; message: string }) => void;
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  let current!: ReturnType<typeof useArena>;
  let sequence = 0;
  const toast = vi.spyOn(notify, 'pushToast').mockImplementation(() => undefined);
  const send = vi.fn(() => `arena-${++sequence}`);
  const frame = {
    editorArena: send,
    onArenaError: (callback: typeof receive) => ((receive = callback), vi.fn()),
    onArenaApplied: (callback: typeof applied) => ((applied = callback), vi.fn()),
    setMode: vi.fn(),
  } as unknown as GameFrameController;
  function Harness() {
    current = useArena(frame, 'game', vi.fn());
    return <ArenaPanel arena={current} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  const oldReset = send.mock.results.at(-1)!.value as string;
  act(() => current.close());
  const oldClose = send.mock.results.at(-1)!.value as string;
  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
  act(() => applied({ phase: 'close', operationId: oldClose }));
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  act(() => receive({ phase: 'reset', operationId: oldReset, message: 'failed' }));
  expect(current.playing).toBe(true);
  expect(toast).not.toHaveBeenCalled();
  toast.mockRestore();
});

it('clears recovery after a later close acknowledges that rollback succeeded', () => {
  let receive!: (failure: { phase: 'edit' | 'play' | 'reset' | 'close'; operationId: string; message: string }) => void;
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  let current!: ReturnType<typeof useArena>;
  let sequence = 0;
  const send = vi.fn(() => `arena-${++sequence}`);
  const frame = {
    editorArena: send,
    onArenaError: (callback: typeof receive) => ((receive = callback), vi.fn()),
    onArenaApplied: (callback: typeof applied) => ((applied = callback), vi.fn()),
    setMode: vi.fn(),
  } as unknown as GameFrameController;
  function Harness() {
    current = useArena(frame, 'game', vi.fn());
    return <ArenaPanel arena={current} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  act(() => current.close());
  const failedClose = send.mock.results.at(-1)!.value as string;
  act(() => receive({ phase: 'close', operationId: failedClose, message: 'failed' }));
  expect(current.recoveryRequired).toBe(true);
  expect(screen.getByRole('button', { name: 'Slime' })).toBeDisabled();
  act(() => current.close());
  const retry = send.mock.results.at(-1)!.value as string;
  act(() => applied({ phase: 'close', operationId: retry }));
  expect(current.recoveryRequired).toBe(false);
});

it('ends the arena when a room attaches and blocks it while a room is open', () => {
  let interrupted!: (result: { recovered: boolean }) => void;
  let current!: ReturnType<typeof useArena>;
  const toast = vi.spyOn(notify, 'pushToast').mockImplementation(() => undefined);
  const frame = {
    editorArena: vi.fn(() => 'arena-1'),
    onArenaInterrupted: (callback: typeof interrupted) => ((interrupted = callback), vi.fn()),
    setMode: vi.fn(),
  } as unknown as GameFrameController;
  function Harness({ available }: { available: boolean }) {
    current = useArena(frame, 'game', vi.fn(), false, available);
    return <ArenaPanel arena={current} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  const view = render(<Harness available />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  act(() => interrupted({ recovered: true }));
  expect(current.active).toBe(false);
  expect(current.playing).toBe(false);
  expect(toast).toHaveBeenCalledWith('Arena playtests are unavailable in multiplayer rooms.');
  view.rerender(<Harness available={false} />);
  expect(screen.getByRole('button', { name: 'Slime' })).toBeDisabled();
  toast.mockRestore();
});

it('keeps a failed close blocked until recovery is acknowledged', () => {
  let receive!: (failure: { phase: 'edit' | 'play' | 'reset' | 'close'; operationId: string; message: string }) => void;
  let current!: ReturnType<typeof useArena>;
  let sequence = 0;
  const send = vi.fn(() => `arena-${++sequence}`);
  const frame = {
    editorArena: send,
    onArenaError: (callback: typeof receive) => ((receive = callback), vi.fn()),
    setMode: vi.fn(),
  } as unknown as GameFrameController;
  function Harness() {
    current = useArena(frame, 'game', vi.fn());
    return <ArenaPanel arena={current} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  act(() => current.close());
  const close = send.mock.results.at(-1)!.value as string;
  act(() => receive({ phase: 'close', operationId: close, message: 'failed' }));
  expect(current.recoveryRequired).toBe(true);
  act(() => current.close());
  expect(current.recoveryRequired).toBe(true);
  expect(send).toHaveBeenLastCalledWith({ phase: 'close', layout: [] });
});

it('reports an unacknowledged Reset while keeping the editor available for retry', () => {
  vi.useFakeTimers();
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  let sequence = 0;
  const send = vi.fn(() => `arena-${++sequence}`);
  const setMode = vi.fn();
  const frame = {
    editorArena: send,
    onArenaApplied: (callback: typeof applied) => ((applied = callback), vi.fn()),
    setMode,
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    return <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  try {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    const reset = screen.getByRole('button', { name: 'Reset' });
    fireEvent.click(reset);
    const first = send.mock.results.at(-1)!.value;
    expect(setMode).toHaveBeenLastCalledWith('edit');
    expect(reset).toBeEnabled();
    act(() => vi.advanceTimersByTime(5_000));
    expect(screen.getByRole('alert')).toHaveTextContent('Arena reset timed out. Select Reset to try again.');

    fireEvent.click(reset);
    const retry = send.mock.results.at(-1)!.value;
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(5_000));
    act(() => applied({ phase: 'reset', operationId: first }));
    expect(screen.getByRole('alert')).toHaveTextContent('Arena reset timed out');
    act(() => applied({ phase: 'reset', operationId: retry }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(reset);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    act(() => vi.advanceTimersByTime(5_000));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(setMode).toHaveBeenLastCalledWith('play');
  } finally {
    vi.useRealTimers();
  }
});

it('blocks layout changes during a sent close and preserves the layout on recovery', async () => {
  let receive!: (failure: { phase: 'close'; operationId: string; message: string }) => void;
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  let arena!: ReturnType<typeof useArena>;
  let sequence = 0;
  const enemy = { id: 'slime', label: 'Slime' };
  const send = vi.fn(() => `arena-${++sequence}`);
  const project = vi.fn().mockResolvedValue([3, 0, 8]);
  const frame = {
    editorArena: send,
    onArenaError: (callback: typeof receive) => ((receive = callback), vi.fn()),
    onArenaApplied: (callback: typeof applied) => ((applied = callback), vi.fn()),
    setMode: vi.fn(),
    project,
  } as unknown as GameFrameController;
  function Harness() {
    arena = useArena(frame, 'game', vi.fn());
    return <ArenaPanel arena={arena} disabled={false} enemies={[enemy]} />;
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  await act(async () => arena.place({ x: 0.4, y: 0.6 }));
  const layout = arena.layout;
  act(() => arena.close());
  const close = send.mock.results.at(-1)!.value;
  expect(screen.getByRole('button', { name: 'Slime' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Remove Slime (3, 0, 8)' })).toBeDisabled();
  act(() => {
    arena.select(enemy);
    arena.remove(layout[0]!.id);
    arena.place({ x: 0.6, y: 0.4 });
  });
  expect(send).toHaveBeenLastCalledWith({ phase: 'close', layout });
  expect(project).toHaveBeenCalledTimes(1);

  act(() => receive({ phase: 'close', operationId: close, message: 'failed' }));
  expect(arena.recoveryRequired).toBe(true);
  expect(arena.layout).toEqual(layout);
  act(() => arena.close(true));
  act(() => applied({ phase: 'close', operationId: send.mock.results.at(-1)!.value }));
  expect(screen.getByRole('button', { name: 'Slime' })).toBeEnabled();
  expect(arena.layout).toEqual(layout);
});

it('pauses play if a close acknowledgement never arrives and accepts a late acknowledgement', () => {
  vi.useFakeTimers();
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  let current!: ReturnType<typeof useArena>;
  const toast = vi.spyOn(notify, 'pushToast').mockImplementation(() => undefined);
  const frame = {
    editorArena: vi.fn(() => 'arena-close'),
    onArenaApplied: (callback: typeof applied) => ((applied = callback), vi.fn()),
    setMode: vi.fn(),
  } as unknown as GameFrameController;
  function Harness() {
    current = useArena(frame, 'game', vi.fn());
    return <ArenaPanel arena={current} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  try {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
    act(() => current.close());
    expect(current.pending).toBe(1);
    act(() => vi.advanceTimersByTime(5_001));
    expect(current.recoveryRequired).toBe(true);
    expect(toast).toHaveBeenCalledWith('Could not close the arena. Saving is paused. Use Retry arena close.');
    act(() => applied({ phase: 'close', operationId: 'arena-close' }));
    expect(current.recoveryRequired).toBe(false);
    expect(current.active).toBe(false);
  } finally {
    toast.mockRestore();
    vi.useRealTimers();
  }
});

it('does not clear a newer recovery when an older close is acknowledged', () => {
  vi.useFakeTimers();
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  let current!: ReturnType<typeof useArena>;
  let sequence = 0;
  const toast = vi.spyOn(notify, 'pushToast').mockImplementation(() => undefined);
  const send = vi.fn(() => `arena-${++sequence}`);
  const frame = {
    editorArena: send,
    onArenaApplied: (callback: typeof applied) => ((applied = callback), vi.fn()),
    setMode: vi.fn(),
  } as unknown as GameFrameController;
  function Harness() {
    current = useArena(frame, 'game', vi.fn());
    return <ArenaPanel arena={current} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />;
  }
  try {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
    act(() => current.close());
    const firstClose = send.mock.results.at(-1)!.value as string;
    act(() => vi.advanceTimersByTime(5_001));
    act(() => current.close(true));
    const secondClose = send.mock.results.at(-1)!.value as string;
    act(() => vi.advanceTimersByTime(5_001));
    expect(current.recoveryRequired).toBe(true);
    act(() => applied({ phase: 'close', operationId: firstClose }));
    expect(current.recoveryRequired).toBe(true);
    act(() => applied({ phase: 'close', operationId: secondClose }));
    expect(current.recoveryRequired).toBe(false);
  } finally {
    toast.mockRestore();
    vi.useRealTimers();
  }
});

it('reports a failed final placement update after a pending close', async () => {
  let receive!: (failure: { phase: 'edit' | 'play' | 'reset' | 'close'; operationId: string; message: string }) => void;
  let close!: () => void;
  let resolve!: (position: [number, number, number]) => void;
  let sequence = 0;
  const send = vi.fn(() => `arena-${++sequence}`);
  const toast = vi.spyOn(notify, 'pushToast').mockImplementation(() => undefined);
  const frame = {
    editorArena: send,
    onArenaError: (callback: typeof receive) => ((receive = callback), vi.fn()),
    setMode: vi.fn(),
    project: () => new Promise((done) => (resolve = done)),
  } as unknown as GameFrameController;
  function Harness() {
    const arena = useArena(frame, 'game', vi.fn());
    close = arena.close;
    return (
      <>
        <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} />
        <ArenaSurface arena={arena} />
      </>
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(screen.getByLabelText('Arena placement'));
  act(() => close());
  await act(async () => resolve([3, 0, 8]));
  const edit = send.mock.results.at(-2)!.value as string;
  act(() => receive({ phase: 'edit', operationId: edit, message: 'failed' }));
  expect(toast).toHaveBeenCalledWith('Could not update the arena. Try again.');
  toast.mockRestore();
});

it.each(['reset', 'close'] as const)('notifies about a failed %s after the arena panel unmounts', (phase) => {
  let receive!: (failure: { phase: 'edit' | 'play' | 'reset' | 'close'; operationId: string; message: string }) => void;
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  let sequence = 0;
  const send = vi.fn(() => `arena-${++sequence}`);
  const toast = vi.spyOn(notify, 'pushToast').mockImplementation(() => undefined);
  const frame = {
    editorArena: send,
    onArenaError: vi.fn((callback) => {
      receive = callback;
      return vi.fn();
    }),
    onArenaApplied: (callback: typeof applied) => ((applied = callback), vi.fn()),
    setMode: vi.fn(),
  } as unknown as GameFrameController;
  function Harness() {
    const [panelOpen, setPanelOpen] = useState(true);
    const arena = useArena(frame, 'game', vi.fn());
    return (
      <>
        <button
          onClick={() => {
            arena.close();
            setPanelOpen(false);
          }}
        >
          Close panel
        </button>
        <button onClick={() => setPanelOpen(true)}>Open panel</button>
        {panelOpen ? <ArenaPanel arena={arena} disabled={false} enemies={[{ id: 'slime', label: 'Slime' }]} /> : null}
      </>
    );
  }
  try {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(screen.queryByRole('button', { name: 'Slime' })).not.toBeInTheDocument();
    const operationId = send.mock.results.at(phase === 'reset' ? -2 : -1)!.value as string;
    const closeId = send.mock.results.at(-1)!.value as string;
    act(() => receive({ phase, operationId, message: 'failed' }));
    const expected =
      phase === 'close'
        ? 'Could not close the arena. Saving is paused. Use Retry arena close.'
        : 'Could not reset the arena. Try again.';
    expect(toast).toHaveBeenCalledExactlyOnceWith(expected);
    fireEvent.click(screen.getByRole('button', { name: 'Open panel' }));
    expect(screen.getByRole('alert')).toHaveTextContent(expected);
    if (phase === 'reset') act(() => applied({ phase: 'close', operationId: closeId }));
    fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
    if (phase === 'close') {
      expect(screen.getByRole('alert')).toHaveTextContent(expected);
      expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
    } else {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled();
    }
    act(() => receive({ phase, operationId, message: 'late' }));
    expect(toast).toHaveBeenCalledTimes(1);
  } finally {
    toast.mockRestore();
  }
});
