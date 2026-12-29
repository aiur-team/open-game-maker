import type { Envelope, HostToGame } from '@ogm/contracts';
import { gameToHostSchema } from '@ogm/contracts/bridge';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { boot } from './boot.js';
import { createAudio } from '../audio/index.js';
import { FakeAudioContext, FakeWindow, asWindow, contextConstructor } from '../audio/test/fake-audio.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';

const bridge = vi.hoisted(() => ({
  onMessage: undefined as ((message: Envelope<string, unknown>) => void) | undefined,
  send: vi.fn(),
}));

vi.mock('@ogm/iframe-bridge', () => ({
  openGameBridge: vi.fn((options: { onMessage: (message: Envelope<string, unknown>) => void }) => {
    bridge.onMessage = options.onMessage;
    return { ready: Promise.resolve(), send: bridge.send, close: vi.fn(), request: vi.fn() };
  }),
}));

let id = 0;
const message = <T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) =>
  ({ v: 1, id: `host-${++id}`, t, payload }) as Extract<HostToGame, { t: T }>;
async function start(mode: 'play' | 'edit') {
  const pending = boot(createCounterGame().module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode, build: 'draft', playerIndex: 0 }));
  return pending;
}
const reports = () =>
  bridge.send.mock.calls
    .map(([envelope]) => envelope as Envelope<string, unknown>)
    .filter(({ t }) => t === 'editor.playing');
const last = () => reports().at(-1)?.payload;

let audio: ReturnType<typeof createAudio>;
beforeEach(() => {
  bridge.send.mockReset();
  bridge.onMessage = undefined;
  const context = new FakeAudioContext();
  audio = createAudio({
    rng: () => 0.5,
    loader: { audio: () => Promise.reject(new Error('No file here')) },
    logger: { warn: vi.fn() },
    win: asWindow(new FakeWindow()),
    AudioContextCtor: contextConstructor(context),
  });
});
afterEach(() => audio.dispose());

const floors = { control: 'music.floors', pick: 't1:example-pack/cave@1' };

it('tells the editor what a game plays in its places, also while it plays from there', async () => {
  const runtime = await start('edit');
  audio.music('default', { vol: 0.4, slot: { ...floors, missing: true } });
  expect(last()).toEqual({ music: { ...floors, missing: true, vol: 0.4 } });
  expect(gameToHostSchema.safeParse(reports()[0]).success).toBe(true);
  bridge.onMessage!(message('mode.set', { mode: 'play' }));
  const swing = { control: 'sfx.sword', pick: 't1:example-pack/swing@1' };
  audio.play('swing', { slot: swing });
  audio.playOneOf(['swing'], { slot: swing });
  await vi.waitFor(() => expect(last()).toMatchObject({ music: floors, effects: [swing] }));
  audio.music('title');
  await vi.waitFor(() => expect(last()).toEqual({ music: null }));
  runtime.dispose();
  const { length } = reports();
  audio.music('cave', { slot: floors });
  expect(reports()).toHaveLength(length);
});

it('says nothing in normal play, and begins once the editor opens', async () => {
  const runtime = await start('play');
  audio.musicStems([{ id: 'drums' }, { id: 'bass' }], { slot: floors });
  audio.play('swing', { slot: { control: 'sfx.sword', pick: 'swing' } });
  expect(reports()).toEqual([]);
  bridge.onMessage!(message('mode.set', { mode: 'edit' }));
  expect(reports().map(({ payload }) => payload)).toEqual([{ music: floors }]);
  audio.stop();
  await vi.waitFor(() => expect(last()).toEqual({ music: null }));
  runtime.dispose();
});
