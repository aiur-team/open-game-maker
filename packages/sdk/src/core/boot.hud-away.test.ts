import type { Envelope } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { boot } from './boot.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';

const bridge = vi.hoisted(() => ({
  onMessage: undefined as ((message: Envelope<string, unknown>) => void) | undefined,
}));
vi.mock('@ogm/iframe-bridge', () => ({
  openGameBridge: vi.fn((options: { onMessage: (message: Envelope<string, unknown>) => void }) => {
    bridge.onMessage = options.onMessage;
    return { ready: Promise.resolve(), send: vi.fn(), close: vi.fn(), request: vi.fn() };
  }),
}));

const receive = (t: string, payload: unknown = {}) => bridge.onMessage!({ v: 1, id: t, t, payload });

async function start(mode: 'play' | 'edit') {
  const game = createCounterGame().module;
  game.manifest = { ...game.manifest, capabilities: ['live-edit'] };
  const mount = game.mount;
  game.mount = async (...args) => ({ ...(await mount(...args)), liveEdit: { setMode: vi.fn(), applyScene: vi.fn() } });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  receive('hello', { protocol: 1, capabilities: [], mode, build: 'draft', playerIndex: 0 });
  return pending;
}

const element = (attribute?: string) => {
  const made = document.body.appendChild(document.createElement('div'));
  if (attribute) made.setAttribute(attribute, '');
  return made;
};
const visibility = (of: Element) => getComputedStyle(of).visibility;

afterEach(() => {
  bridge.onMessage = undefined;
  document.body.replaceChildren();
});

it('takes a data-gm-hud element away in edit and brings it back in play', async () => {
  const runtime = await start('play');
  const hud = element('data-gm-hud');
  const other = element();
  expect(document.documentElement.dataset.gmMode).toBe('play');
  expect(visibility(hud)).toBe('visible');
  receive('mode:edit');
  expect(document.documentElement.dataset.gmMode).toBe('edit');
  expect(visibility(hud)).toBe('hidden');
  expect(visibility(other)).toBe('visible');
  receive('mode:play');
  expect(visibility(hud)).toBe('visible');
  receive('mode.set', { mode: 'edit' });
  expect(visibility(hud)).toBe('hidden');
  runtime.dispose();
  expect(document.documentElement.dataset.gmMode).toBeUndefined();
  expect(visibility(hud)).toBe('visible');
});

it('has the HUD away from the start of a game that opens in edit', async () => {
  const hud = element('data-gm-hud');
  const runtime = await start('edit');
  expect(visibility(hud)).toBe('hidden');
  runtime.dispose();
});
