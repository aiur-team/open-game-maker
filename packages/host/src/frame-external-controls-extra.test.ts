import { afterEach, expect, it, vi } from 'vitest';

import { manifest, phoneFrame } from './frame-controls.fixture.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it.each([
  { route: 'the game on an embed without a pause menu', capabilities: [], hostOwnsPause: false },
  { route: 'the game on an embed without menu resume', capabilities: ['host.pause'], hostOwnsPause: false },
  { route: 'the host system handler', capabilities: ['host.pause', 'host.menuResume'], hostOwnsPause: true },
])('routes physical Start to $route without a duplicate pause', ({ capabilities, hostOwnsPause }) => {
  let pressed = 9;
  vi.stubGlobal('navigator', {
    ...navigator,
    getGamepads: () => [
      {
        id: 'test-pad',
        index: 0,
        connected: true,
        mapping: 'standard',
        timestamp: 0,
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 16 }, (_, index) => ({
          pressed: index === pressed,
          touched: false,
          value: Number(index === pressed),
        })),
      },
    ],
  });
  const onSystemButton = vi.fn();
  const { frame, game } = phoneFrame({ onSystemButton, capabilities });
  const send = vi.spyOn(frame.bridge, 'send');
  game('ready', {
    protocol: 1,
    manifest: {
      inputs: {
        actions: { go: 'button', start: 'button' },
        externalPauseAction: 'start',
        controls: {
          gameplay: { layout: 'tap', buttons: [{ action: 'go', icon: 'confirm', label: 'Go', behavior: 'tap' }] },
        },
      },
    },
    marks: [],
  });
  frame.gamepads.poll(100);
  frame.gamepads.poll(125);
  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({ actions: hostOwnsPause ? { go: false } : { go: false, start: true } }),
  );
  if (hostOwnsPause) {
    expect(onSystemButton).toHaveBeenCalledExactlyOnceWith('pause', { deviceIndex: 0, button: 'start' });
  } else {
    expect(onSystemButton).not.toHaveBeenCalled();
  }
  pressed = 0;
  frame.gamepads.poll(200);
  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({ actions: hostOwnsPause ? { go: true } : { go: true, start: false } }),
  );
  frame.dispose();
});

it('uses external per-context gamepad bindings including analog axes without leaking gameplay into menus', () => {
  let pressed = 5;
  vi.stubGlobal('navigator', {
    ...navigator,
    getGamepads: () => [
      {
        id: 'test-pad',
        index: 0,
        connected: true,
        mapping: 'standard',
        timestamp: 0,
        axes: [0.3, -0.7, 0, 0],
        buttons: Array.from({ length: 16 }, (_, index) => ({
          pressed: index === pressed,
          touched: false,
          value: index === 7 ? 0.8 : Number(index === pressed),
        })),
      },
    ],
  });
  const { frame, game } = phoneFrame();
  const send = vi.spyOn(frame.bridge, 'send');
  game('ready', {
    protocol: 1,
    manifest: {
      inputs: {
        actions: { fire: 'button', throttle: 'axis', pitch: 'axis', confirm: 'button', start: 'button' },
        externalPauseAction: 'start',
        externalGamepadMappings: {
          gameplay: { fire: 'rb', throttle: 'rt', pitch: 'leftStickY' },
          menu: { confirm: 'a' },
        },
        controls: {
          gameplay: { layout: 'tap', buttons: [{ action: 'fire', icon: 'attack', label: 'Fire', behavior: 'tap' }] },
          menu: { layout: 'tap', buttons: [{ action: 'confirm', icon: 'confirm', label: 'OK', behavior: 'tap' }] },
        },
      },
    },
    marks: [],
  });
  frame.gamepads.poll(100);
  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({
      actions: { fire: true, throttle: 0.8, pitch: -0.7, start: false },
    }),
  );
  game('host.controls', { layout: 'menu' });
  pressed = 0;
  frame.gamepads.poll(200);
  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({
      actions: { confirm: true, start: false },
    }),
  );
  game('host.controls', { layout: 'none' });
  frame.gamepads.poll(300);
  expect(send).toHaveBeenLastCalledWith('input.frame', expect.objectContaining({ actions: { start: false } }));
  frame.dispose();
});

it('accepts external gamepad mappings with unrelated input overrides', () => {
  const { frame, game } = phoneFrame({ inputMapping: { touch: 'tap' } });
  expect(() =>
    game('ready', {
      protocol: 1,
      manifest: { inputs: { actions: { fire: 'button' }, externalGamepadMappings: { gameplay: { fire: 'a' } } } },
      marks: [],
    }),
  ).not.toThrow();
  frame.dispose();
});

it('keeps an external action on its declared binding when an override tries to use reserved Start', () => {
  let pressed = 0;
  vi.stubGlobal('navigator', {
    ...navigator,
    getGamepads: () => [
      {
        id: 'pad',
        index: 0,
        connected: true,
        mapping: 'standard',
        timestamp: 0,
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 16 }, (_, index) => ({
          pressed: index === pressed,
          value: Number(index === pressed),
          touched: false,
        })),
      },
    ],
  });
  const { frame, game } = phoneFrame({ inputMapping: { gamepad: { fire: 'start' } } });
  const send = vi.spyOn(frame.bridge, 'send');
  game('ready', {
    protocol: 1,
    manifest: {
      inputs: {
        actions: { fire: 'button', confirm: 'button', start: 'button' },
        externalPauseAction: 'start',
        externalGamepadMappings: { gameplay: { fire: 'rb', confirm: 'a' } },
      },
    },
    marks: [],
  });
  frame.gamepads.poll(100);
  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({ actions: { fire: false, confirm: true, start: false } }),
  );
  pressed = 5;
  frame.gamepads.poll(200);
  expect(send).toHaveBeenLastCalledWith(
    'input.frame',
    expect.objectContaining({ actions: { fire: true, confirm: false, start: false } }),
  );
  frame.dispose();
});

it('keeps controls sent during mount and updates availability independently of counts', () => {
  const { frame, game, layer } = phoneFrame();
  const ready = { protocol: 1, manifest, marks: [], firstFrameSignal: true };
  const controls = { layout: 'gameplay', badges: { use: 2, cast: 0 } };
  const button = (action: string) => layer.querySelector<HTMLElement>(`[data-action="${action}"]`)!;
  game('host.controls', { ...controls, disabled: { use: true } });
  game('ready', ready);
  game('load.frame', {});
  expect(button('use').getAttribute('aria-disabled')).toBe('true');
  expect(button('use').querySelector('[data-badge]')?.textContent).toBe('2');
  game('host.controls', { ...controls, disabled: { cast: false } });
  expect(button('use').hasAttribute('aria-disabled')).toBe(false);
  expect(button('use').querySelector('[data-badge]')?.textContent).toBe('2');
  expect(button('cast').getAttribute('aria-disabled')).toBe('true');
  game('host.controls', { layout: 'gameplay', disabled: { use: true } });
  expect(button('use').getAttribute('aria-disabled')).toBe('true');
  expect(button('use').querySelector('[data-badge]')).toBeNull();
  game('host.controls', { ...controls, disabled: { use: true } });
  frame.dispose();

  /* The shell replaces the frame on reload. */
  const replacement = phoneFrame();
  replacement.game('ready', ready);
  const reloadedButton = replacement.layer.querySelector('[data-action="use"]')!;
  expect(reloadedButton.hasAttribute('aria-disabled')).toBe(false);
  expect(reloadedButton.querySelector('[data-badge]')).toBeNull();
  replacement.frame.dispose();
});
