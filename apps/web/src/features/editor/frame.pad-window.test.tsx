import { cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GamepadPoller, type GameFrameOptions } from '@gm/host';
import type { ActionFrame, DesignDoc } from '@ogm/contracts';

import { GlassDialog } from '../../components/glass';
import { startGamepadPoller } from '../../lib/input/gamepad';
import { mountGameFrame, type MountGameFrameOptions } from './frame';

const [A, B, SELECT, START] = [0, 1, 8, 9];
let held: number[] = [];
let ticks: FrameRequestCallback[] = [];
const stops: (() => void)[] = [];
let now = 0;

beforeEach(() => {
  held = [];
  ticks = [];
  now = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => ticks.push(callback));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => [
      {
        ...{ id: 'pad', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], timestamp: 0 },
        buttons: Array.from({ length: 17 }, (_, index) => ({
          pressed: held.includes(index),
          touched: held.includes(index),
          value: Number(held.includes(index)),
        })),
      },
    ],
  });
  // jsdom lays nothing out, and a window without a box counts as closed.
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 9, 9)] as unknown as DOMRectList);
});

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'getGamepads');
});

/** The app's own poller and the one of a running game, both reading the same controller. */
function play(appFirst: boolean, container: HTMLElement, options: Partial<MountGameFrameOptions> = {}) {
  let frameOptions!: GameFrameOptions;
  const send = vi.fn();
  const listeners = new Map<string, (payload: never) => void>();
  const controller = mountGameFrame({
    container,
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    hostBack: true,
    design: { rev: 0, doc: {} as DesignDoc },
    onPauseRequest: vi.fn(),
    create: (value) => {
      frameOptions = value;
      const on = (type: string, callback: (payload: never) => void) => {
        listeners.set(type, callback);
        return () => listeners.delete(type);
      };
      return { bridge: { dropped: 0 }, on, send, setMode: vi.fn(), setSettings: vi.fn(), dispose: vi.fn() } as never;
    },
    ...options,
  });
  listeners.get('host.back')?.({ enabled: true } as never);
  const heard: string[] = [];
  const poller = new GamepadPoller({
    appHasPad: frameOptions.appHasPad,
    onSystemButton: (button, _player, input) => frameOptions.onSystemButton?.(button, input),
  });
  poller.setMapping({ confirm: 'south', back: 'east' }, { confirm: 'button', back: 'button' });
  poller.onFrame(({ actions }: ActionFrame) => {
    for (const [action, on] of Object.entries(actions)) if (on) heard.push(action);
  });
  const starts = [() => stops.push(startGamepadPoller()), () => (poller.start(), stops.push(() => poller.stop()))];
  for (const start of appFirst ? starts : starts.reverse()) start();
  stops.push(() => controller.dispose());
  return { heard, send };
}

/** One frame of the browser for each entry: the buttons that are down in it. */
async function frames(...states: number[][]) {
  for (const state of states) {
    held = state;
    now += 300;
    for (const tick of ticks.splice(0)) {
      tick(now);
      await Promise.resolve();
    }
    await new Promise((resolve) => setTimeout(resolve));
  }
}

function Windows({ nested = false }: { nested?: boolean }) {
  const [open, setOpen] = useState(nested ? 2 : 1);
  return (
    <>
      {open > 0 ? (
        <GlassDialog title="Outer" onClose={() => setOpen(0)}>
          <button onClick={() => setOpen(0)}>Close outer</button>
        </GlassDialog>
      ) : null}
      {open > 1 ? (
        <GlassDialog title="Inner" onClose={() => setOpen(1)}>
          <button onClick={() => setOpen(1)}>Close inner</button>
        </GlassDialog>
      ) : null}
    </>
  );
}

const inPage = () => document.body.appendChild(document.createElement('div'));

it.each([
  ['A', A, 'confirm', true],
  ['A', A, 'confirm', false],
  ['B', B, 'back', true],
  ['B', B, 'back', false],
] as const)('%s closes a window without pressing the game under it (%i, %s, app reads first: %s)', async (...row) => {
  const [, button, action, appFirst] = row;
  render(<Windows />);
  const { heard } = play(appFirst, inPage());
  await frames([], [button]);
  expect(screen.queryByRole('dialog')).toBeNull();
  await frames([button], [button], []);
  expect(heard).toEqual([]);
  await frames([button]);
  expect(heard).toEqual([action]);
});

it('keeps the controller while an outer window is open, and lets go when it goes away by itself', async () => {
  const view = render(<Windows nested />);
  const { heard } = play(true, inPage());
  await frames([], [B], []);
  expect(screen.getByRole('dialog', { name: 'Outer' })).toBeVisible();
  expect(screen.queryByRole('dialog', { name: 'Inner' })).toBeNull();
  await frames([5], [5, 3], []);
  expect(heard).toEqual([]);
  view.unmount();
  await frames([], [A]);
  expect(heard).toEqual(['confirm']);
});

it('gives the controller to a game that plays inside a window, but not under a second one', async () => {
  render(
    <GlassDialog title="Review" onClose={vi.fn()}>
      <div data-testid="game" />
    </GlassDialog>,
  );
  const { heard } = play(true, screen.getByTestId('game'));
  await frames([], [A], []);
  expect(heard).toEqual(['confirm']);
  render(<Windows />);
  await frames([], [B], [B], []);
  expect(screen.queryByRole('dialog', { name: 'Outer' })).toBeNull();
  expect(heard).toEqual(['confirm']);
});

it('keeps the controller from the first moment of the app’s menu, and Start still asks for that menu', async () => {
  let menu = false;
  const onPauseRequest = vi.fn(() => void (menu = true));
  const { heard } = play(true, inPage(), { isHostMenuOpen: () => menu, onPauseRequest });
  await frames([], [START], []);
  expect(onPauseRequest).toHaveBeenCalledOnce();
  await frames([A], []);
  expect(heard).toEqual([]);
});

it('does not send the game Back for a Select under a window', async () => {
  render(<Windows />);
  const { send } = play(true, inPage());
  await frames([], [SELECT], []);
  expect(send).not.toHaveBeenCalledWith('navigation.back', {});
});
