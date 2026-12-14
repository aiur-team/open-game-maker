// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

import { createMenu, type Menu } from '../menu/index.js';
import { SdkHostApi } from './host-api.js';

const open: { dispose(): void }[] = [];
afterEach(() => {
  for (const item of open.splice(0).reverse()) item.dispose();
});

function setup() {
  const send = vi.fn();
  const host = new SdkHostApi(send, () => undefined);
  open.push(host);
  const menu = (options: Partial<Parameters<typeof createMenu>[0]> = {}): Menu => {
    const created = createMenu({ root: document.createElement('div'), ...options });
    open.push(created);
    return created;
  };
  const shown = () => send.mock.calls.filter(([type]) => type === 'host.back').at(-1)?.[1].enabled ?? false;
  return { send, host, menu, shown };
}

it('shows Back on a menu the game never asked Back for, and only the title opts out', () => {
  const { menu, shown } = setup();
  menu({ rootScreen: true });
  expect(shown()).toBe(false);
  const lobby = menu();
  expect(shown()).toBe(true);
  lobby.dispose();
  expect(shown()).toBe(false);
});

it('keeps Back on a lobby while the game says disabled, and runs the menu way out', () => {
  const { host, menu, shown } = setup();
  const gameBack = vi.fn();
  const leave = vi.fn();
  host.back.on(gameBack);
  menu({ onBack: leave });
  host.back.set({ enabled: false });
  expect(shown()).toBe(true);
  host.dispatchBack();
  expect(leave).toHaveBeenCalledOnce();
  expect(gameBack).not.toHaveBeenCalled();
});

it("prefers the game's enabled handler over the menu's", () => {
  const { host, menu } = setup();
  const gameBack = vi.fn();
  const leave = vi.fn();
  host.back.on(gameBack);
  host.back.set({ enabled: true });
  menu({ onBack: leave });
  host.dispatchBack();
  expect(gameBack).toHaveBeenCalledOnce();
  expect(leave).not.toHaveBeenCalled();
});

it('asks the host for the root screen when nothing handles Back, and never during play', () => {
  const { send, host, menu } = setup();
  host.dispatchBack();
  expect(send).not.toHaveBeenCalledWith('host.root', {});
  menu();
  host.dispatchBack();
  expect(send).toHaveBeenCalledWith('host.root', {});
});

it('retries text entry with the same request ID and stops after the reply', async () => {
  vi.useFakeTimers();
  const { send, host } = setup();
  send.mockReturnValue('entry');
  host.setCapabilities(['host.textEntry']);
  const options = { kind: 'initials', maxLength: 3 } as const;
  try {
    const result = host.textEntry!.open(options);
    vi.advanceTimersByTime(2_000);
    expect(send.mock.calls).toEqual([
      ['host.textEntry.open', options],
      ['host.textEntry.open', options, undefined, 'entry'],
    ]);
    host.closeTextEntry('entry', 'KEV');
    await expect(result).resolves.toBe('KEV');
    vi.advanceTimersByTime(2_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(host.textEntryActive).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it('releases existing and pending game pointer locks only while text entry is open', async () => {
  const { send, host } = setup();
  send.mockReturnValue('entry');
  host.setCapabilities(['host.textEntry']);
  const gameDocument = document.implementation.createHTMLDocument();
  const canvas = gameDocument.createElement('canvas');
  let target: Element | null = canvas;
  const exitPointerLock = vi.fn(() => {
    target = null;
  });
  Object.defineProperties(gameDocument, {
    pointerLockElement: { get: () => target },
    exitPointerLock: { value: exitPointerLock },
  });
  vi.stubGlobal('document', gameDocument);
  try {
    const result = host.textEntry!.open({ kind: 'initials', maxLength: 3 });
    expect(exitPointerLock).toHaveBeenCalledOnce();

    target = canvas;
    gameDocument.dispatchEvent(new Event('pointerlockchange'));
    expect(exitPointerLock).toHaveBeenCalledTimes(2);

    host.closeTextEntry('entry', null);
    await expect(result).resolves.toBeNull();
    target = canvas;
    gameDocument.dispatchEvent(new Event('pointerlockchange'));
    expect(exitPointerLock).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
