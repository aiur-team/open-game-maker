// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

import { listenLoveRequests } from './messages.js';

it('routes validated URL and text-input requests to the host and stops on disposal', () => {
  const host = { openURL: vi.fn(), textInput: vi.fn() };
  const receive = vi.fn();
  const stop = listenLoveRequests(window, host, { kind: 'name', maxLength: 16 }, receive);
  const request = (detail: unknown) => window.dispatchEvent(new CustomEvent('ogm-love-message', { detail }));
  request('ogm-url:https://example.org/help');
  request('ogm-url:javascript:alert(1)');
  request('ogm-text:1,10,20,200,40');
  request('ogm-text:0,0,0,0,0');
  request('ogm-text:1,NaN,0,0,0');
  expect(host.openURL).toHaveBeenCalledExactlyOnceWith('https://example.org/help');
  expect(host.textInput.mock.calls.map(([value]) => value)).toEqual([
    { enabled: true, rect: { x: 10, y: 20, width: 200, height: 40 }, options: { kind: 'name', maxLength: 16 } },
    { enabled: false, rect: { x: 0, y: 0, width: 0, height: 0 }, options: { kind: 'name', maxLength: 16 } },
  ]);
  expect(receive.mock.calls).toEqual(host.textInput.mock.calls);
  stop();
  request('ogm-url:https://example.org/after-dispose');
  request('ogm-text:1,0,0,0,0');
  expect(host.openURL).toHaveBeenCalledOnce();
  expect(receive).toHaveBeenCalledTimes(2);
});

it('asks a game with several fields what the one drawn there takes', () => {
  const receive = vi.fn();
  const stop = listenLoveRequests(
    window,
    undefined,
    ({ x }) => (x === 28 ? undefined : { kind: 'name', maxLength: 18 }),
    receive,
  );
  const request = (detail: string) => window.dispatchEvent(new CustomEvent('ogm-love-message', { detail }));
  request('ogm-text:1,202,45,90,14');
  request('ogm-text:1,28,27,264,19');
  stop();
  expect(receive.mock.calls[0]![0]).toHaveProperty('options', { kind: 'name', maxLength: 18 });
  expect(receive.mock.calls[1]![0]).not.toHaveProperty('options');
});

it('passes on whether a game is going on, and only as a plain yes or no', () => {
  const say = vi.fn();
  const stop = listenLoveRequests(window, undefined, undefined, undefined, undefined, undefined, say);
  for (const word of ['false', 'true', 'nil', ''])
    window.dispatchEvent(new CustomEvent('ogm-love-message', { detail: `ogm-in-play:${word}` }));
  stop();
  expect(say.mock.calls).toEqual([[false], [true]]);
});

it("passes on the control set the game's script picks", () => {
  const show = vi.fn();
  const stop = listenLoveRequests(window, undefined, undefined, undefined, show);
  window.dispatchEvent(new CustomEvent('ogm-love-message', { detail: 'ogm-controls:menu' }));
  stop();
  window.dispatchEvent(new CustomEvent('ogm-love-message', { detail: 'ogm-controls:gameplay' }));
  expect(show.mock.calls).toEqual([['menu']]);
});
