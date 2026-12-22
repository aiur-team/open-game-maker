import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc, GameManifest } from '@ogm/contracts/browser';

import { mountGameFrame, type MountGameFrameOptions } from './frame';

/* Escape opens the pause menu of a playing game, wherever the keyboard is (#3774). */
let now = 0;

beforeEach(() => {
  now = 10_000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mount(options: Partial<MountGameFrameOptions> = {}, ready = true) {
  const onPauseRequest = vi.fn();
  let host: GameFrameOptions | undefined;
  const controller = mountGameFrame({
    container: document.body.appendChild(document.createElement('div')),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    create: (value) => {
      host = value;
      const stop = () => {};
      return { bridge: { dropped: 0 }, on: () => stop, setMode() {}, setSettings() {}, send() {}, dispose() {} };
    },
    onPauseRequest,
    ...options,
  });
  if (ready) host!.onReady!({ id: 'blobs', title: 'Blobs', inputs: { actions: {} } } as unknown as GameManifest, []);
  /** A key pressed in the game, as its frame reports it. */
  const inGame = (down: boolean, code = 'Escape') => host!.onRawKey!(code, down);
  return { controller, inGame, onPauseRequest };
}

function onPage(type: 'keydown' | 'keyup', target: Element = document.body, init: KeyboardEventInit = {}) {
  target.dispatchEvent(new KeyboardEvent(type, { key: 'Escape', bubbles: true, cancelable: true, ...init }));
}

it('opens the pause menu for an Escape pressed in the game, and for no other key', () => {
  const { controller, inGame, onPauseRequest } = mount();
  inGame(true, 'KeyP');
  expect(onPauseRequest).not.toHaveBeenCalled();
  inGame(true);
  expect(onPauseRequest).toHaveBeenCalledOnce();
  controller.dispose();
});

it('counts a press once while the key is held, also when both the SDK and the frame report it', () => {
  const { controller, inGame, onPauseRequest } = mount();
  inGame(true);
  for (let held = 0; held < 60; held++) {
    now += held ? 33 : 600;
    inGame(true);
  }
  expect(onPauseRequest).toHaveBeenCalledOnce();
  inGame(false);
  inGame(true);
  expect(onPauseRequest).toHaveBeenCalledTimes(2);
  // This release got lost, as it does when the focus moves away in between.
  now += 1_001;
  inGame(true);
  expect(onPauseRequest).toHaveBeenCalledTimes(3);
  controller.dispose();
});

it('does not open the menu again with the press that closed it', () => {
  const { controller, inGame, onPauseRequest } = mount();
  const resume = document.body.appendChild(document.createElement('button'));
  resume.addEventListener('keydown', (event) => event.preventDefault());
  onPage('keydown', resume);
  // The game has the keyboard again while the key is still down.
  now += 40;
  inGame(true);
  inGame(false);
  expect(onPauseRequest).not.toHaveBeenCalled();
  inGame(true);
  expect(onPauseRequest).toHaveBeenCalledOnce();
  controller.dispose();
});

it('opens the menu from the page around the game, and leaves Escape to a text field and to who used it', () => {
  const { controller, onPauseRequest } = mount();
  const field = document.body.appendChild(document.createElement('input'));
  onPage('keydown', field);
  onPage('keyup', field);
  const popover = document.body.appendChild(document.createElement('div'));
  popover.addEventListener('keydown', (event) => event.preventDefault());
  onPage('keydown', popover);
  onPage('keyup', popover);
  onPage('keydown', document.body, { repeat: true });
  onPage('keyup');
  // A controller's B is sent as an Escape too.
  document.body.dispatchEvent(
    Object.defineProperty(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }), 'ogmGamepad', {
      value: true,
    }),
  );
  expect(onPauseRequest).not.toHaveBeenCalled();
  onPage('keydown');
  onPage('keyup');
  expect(onPauseRequest).toHaveBeenCalledOnce();
  // The Menu button has the focus after a restart.
  onPage('keydown', document.body.appendChild(document.createElement('button')));
  onPage('keyup');
  expect(onPauseRequest).toHaveBeenCalledTimes(2);
  controller.dispose();
  onPage('keydown');
  expect(onPauseRequest).toHaveBeenCalledTimes(2);
});

it('waits for the game to be ready before the page may open its menu', () => {
  const { controller, onPauseRequest } = mount({}, false);
  onPage('keydown');
  expect(onPauseRequest).not.toHaveBeenCalled();
  controller.dispose();
});

it('keeps Escape for the editor, and out of a game behind another screen', () => {
  const editor = mount({ canHandleGamepadStart: () => false });
  editor.inGame(true);
  onPage('keydown');
  expect(editor.onPauseRequest).not.toHaveBeenCalled();
  editor.controller.dispose();

  const container = document.body.appendChild(document.createElement('div'));
  container.inert = true;
  container.setAttribute('inert', '');
  const behind = mount({ container });
  behind.inGame(true);
  onPage('keyup');
  onPage('keydown');
  expect(behind.onPauseRequest).not.toHaveBeenCalled();
  behind.controller.dispose();
});
