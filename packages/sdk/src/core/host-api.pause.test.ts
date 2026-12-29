import { expect, it, vi } from 'vitest';
import { SdkHostApi } from './host-api.js';

it('tells the shell to hide the Pause control on a game menu and show it again in play', () => {
  const send = vi.fn();
  const host = new SdkHostApi(send, vi.fn());
  host.setHostPauseVisible(false);
  host.setHostPauseVisible(true);
  expect(send.mock.calls).toEqual([
    ['host.pause.visible', { visible: false }],
    ['host.pause.visible', { visible: true }],
  ]);
});

it('tells the shell whether a game is going on', () => {
  const send = vi.fn();
  new SdkHostApi(send, vi.fn()).setInPlay(false);
  expect(send).toHaveBeenCalledWith('host.inPlay', { inPlay: false });
});

it('requests the host pause menu', () => {
  const send = vi.fn();
  new SdkHostApi(send, vi.fn()).requestPause();
  expect(send).toHaveBeenCalledWith('host.pause', {});
});
