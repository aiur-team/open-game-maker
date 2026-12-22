import { afterEach, expect, it, vi } from 'vitest';

import type { GameFrameOptions } from '@gm/host';
import { DesignDocSchema, type DesignDoc, type GameManifest } from '@ogm/contracts/browser';

import { mountGameFrame, type GameFrameController } from './frame';

const manifest = { id: 'cellar', title: 'Goblin Cellar', inputs: { actions: {} } } as GameManifest;
const design = (speed: number): DesignDoc =>
  DesignDocSchema.parse({ schemaVersion: 1, globals: { 'enemy.speed': speed }, entities: {} });
let controller: GameFrameController | undefined;

afterEach(() => controller?.dispose());

/** A running game that was sent `design(1)` as its first design, message `sent-1`. */
function start() {
  let options!: GameFrameOptions;
  let sent = 0;
  const onFault = vi.fn();
  const listeners = new Map<string, (payload: never, replyTo?: string) => void>();
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn((type: string, callback: (payload: never, replyTo?: string) => void) => {
      listeners.set(type, callback);
      return vi.fn();
    }),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    sendTracked: vi.fn(() => `sent-${(sent += 1)}`),
    dispose: vi.fn(),
  };
  const mounted = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'edit',
    design: { rev: 4, doc: design(1) },
    onFault,
    create: (value) => {
      options = value;
      return frame;
    },
  });
  controller = mounted;
  options.onReady?.(manifest, []);
  return {
    game: mounted,
    onFault,
    accept: (id: string) => listeners.get('design.applied')?.({ rev: 4, result: 'live' } as never, id),
    refuse: (replyTo: string, message: string) => options.onError?.({ code: 'apply_failed', message, replyTo }),
  };
}

it.each([
  ['Error: The cellar is full', 'The cellar is full'],
  ['RangeError: Too many bats', 'Too many bats'],
  [
    '[{"code":"too_big","path":["speed"],"message":"Too big: expected number to be <=5"}]',
    'Too big: expected number to be <=5',
  ],
  ['Error', 'Could not apply this change. Please try again.'],
])('runs on with its last design when the game refuses an edit with %s', (message, reason) => {
  const { game, accept, refuse } = start();
  const refused = vi.fn();
  accept('sent-1');
  game.applyDesign(4, design(9), [], refused);
  refuse('sent-2', message);
  expect(refused.mock.calls).toEqual([[reason, design(1)]]);
  expect(game.state().bridgeState).toBe('ready');
  expect(game.captureDesign?.().doc).toEqual(design(1));
});

it('tells the sender of the refused design, also when a newer one is on its way', () => {
  const { game, accept, refuse } = start();
  const [first, second] = [vi.fn(), vi.fn()];
  accept('sent-1');
  game.applyDesign(4, design(9), [], first);
  game.applyDesign(4, design(2), [], second);
  refuse('sent-2', 'Error: Too fast');
  accept('sent-3');
  expect(first).toHaveBeenCalledOnce();
  expect(second).not.toHaveBeenCalled();
  expect(game.captureDesign?.().doc).toEqual(design(2));
});

it('runs on when the refused design was already replaced by the one before it', () => {
  const { game, accept, refuse } = start();
  accept('sent-1');
  game.applyDesign(4, design(9), [], () => undefined);
  game.applyDesign(4, design(1), []);
  refuse('sent-2', 'Error: Too fast');
  accept('sent-3');
  expect(game.state().bridgeState).toBe('ready');
  expect(game.captureDesign?.().doc).toEqual(design(1));
});

it('stops when the game refuses its first design, or one whose sender does not take the news', () => {
  const first = start();
  first.refuse('sent-1', 'Error: Broken');
  expect(first.game.state()).toMatchObject({ bridgeState: 'error', error: 'Error: Broken', errorCode: 'apply_failed' });
  first.game.dispose();

  const later = start();
  later.accept('sent-1');
  later.game.applyDesign(4, design(9), []);
  later.refuse('sent-2', 'Error: Broken');
  expect(later.game.state().bridgeState).toBe('error');
});

it('runs on when the game refuses a design that a room sent, and reports it', () => {
  const { game, accept, refuse, onFault } = start();
  accept('sent-1');
  refuse('room-2', `Error: speed is missing ${'x'.repeat(600)}`);
  expect(game.state().bridgeState).toBe('ready');
  expect(game.captureDesign?.().doc).toEqual(design(1));
  expect(onFault).toHaveBeenCalledOnce();
  const [fault] = onFault.mock.calls[0]!;
  expect(fault).toEqual({
    kind: 'error',
    message: expect.stringMatching(/^apply_failed: Error: speed is missing x+$/u),
  });
  expect(fault.message).toHaveLength(500);
});

it('still stops on its own first design, whatever a room sent before the answer', () => {
  const { game, refuse } = start();
  refuse('room-2', 'Error: speed is missing');
  expect(game.state().bridgeState).toBe('ready');
  refuse('sent-1', 'Error: Broken');
  expect(game.state()).toMatchObject({ bridgeState: 'error', error: 'Error: Broken', errorCode: 'apply_failed' });
});
