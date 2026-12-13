import type { ActionFrame } from '@ogm/contracts/input';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MiniCanvas, MiniContext } from '../mini/index.js';
import { guardSurface } from '../mini/subset.js';
import { deliverMenuFrame, setMenuActionKinds, setMenuControlInputs, setMenuControlLayout } from './host-frames.js';
import { createMenu, type MenuItem } from './index.js';

function miniCanvas() {
  const context = {
    drawImage() {},
    fillRect: vi.fn<MiniContext['fillRect']>(),
    clearRect: vi.fn<MiniContext['clearRect']>(),
    fillText: vi.fn<MiniContext['fillText']>(),
    save: vi.fn(),
    restore: vi.fn(),
    fillStyle: '#000',
    font: '8px test',
    textAlign: 'left',
    textBaseline: 'top',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    translate: vi.fn<MiniContext['translate']>(),
    scale: vi.fn<MiniContext['scale']>(),
    imageSmoothingEnabled: false,
  } satisfies MiniContext;
  // Missing properties throw on the real shim's guarded surfaces too.
  const guarded = new Proxy<MiniContext>(context, {
    get(target, key) {
      if (!Reflect.has(target, key)) throw new TypeError(`Mini context does not allow ${String(key)}`);
      return Reflect.get(target, key);
    },
    set(target, key, value) {
      if (!Reflect.has(target, key)) throw new TypeError(`Mini context does not allow ${String(key)}`);
      return Reflect.set(target, key, value);
    },
  });
  const root = guardSurface<MiniCanvas>({ width: 320, height: 240, getContext: () => guarded }, 'canvas');
  return { root, context };
}

function noDom() {
  const reject = () => {
    throw new TypeError('Mini menus cannot read the DOM');
  };
  vi.spyOn(document, 'hasFocus').mockImplementation(reject);
  vi.spyOn(document, 'createElement').mockImplementation(reject);
  vi.stubGlobal('HTMLElement', undefined);
}

function frame(actions: ActionFrame['actions'] = {}, act = true) {
  deliverMenuFrame({ source: 'gamepad', playerIndex: 0, tick: 0, actions }, act);
}

function press(actions: ActionFrame['actions']) {
  frame();
  frame(actions);
}

const down = { menuMove: { x: 0, y: 1 } };
const confirm = { accept: true };
const back = { cancel: true };

describe('declarative menus', () => {
  const menus: { dispose(): void }[] = [];
  const open = (options: {
    root: HTMLElement | MiniCanvas;
    items: readonly MenuItem[];
    title?: string;
    onBack?: () => void;
    rootScreen?: boolean;
  }) => {
    const menu = createMenu(options);
    menus.push(menu);
    return menu;
  };

  beforeEach(() => {
    setMenuControlInputs({
      actions: { move: 'stick', attack: 'button', menuMove: 'stick', accept: 'button', cancel: 'button' },
      controls: {
        menu: {
          layout: 'dpad',
          stick: 'menuMove',
          buttons: [
            { action: 'cancel', icon: 'back', label: 'Back', behavior: 'tap' },
            { action: 'accept', icon: 'confirm', label: 'Confirm', behavior: 'tap' },
          ],
        },
      },
    });
    setMenuControlLayout('menu');
    frame();
  });

  afterEach(() => {
    for (const menu of menus.reverse()) menu.dispose();
    menus.length = 0;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('shares item identity, primary focus, and activation across the DOM and Mini backends', () => {
    const options = { label: 'Options', onSelect: vi.fn() };
    const play = { label: 'Play', onSelect: vi.fn(), primary: true };
    const unavailable = { label: 'Unavailable', onSelect: vi.fn(), disabled: true };
    const credits = {
      label: 'Credits',
      visits: 0,
      onSelect() {
        this.visits++;
      },
    };
    const items = [options, play, unavailable, credits] as const;
    const dom = document.createElement('div');
    const existing = document.createElement('p');
    dom.append(existing);
    document.body.append(dom);
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const browserMenu = open({ root: dom, items, title: 'Title' });
    expect(browserMenu.focused).toBe(play);
    expect(dom.querySelector('[data-gm-focus]')?.textContent).toBe('Play');
    press(down);
    expect(browserMenu.focused).toBe(credits);
    dom.querySelector<HTMLButtonElement>('button[data-gm-focus]')?.click();
    expect(credits.visits).toBe(1);
    browserMenu.dispose();
    expect([...dom.children]).toEqual([existing]);

    noDom();
    const { root, context } = miniCanvas();
    const miniMenu = open({ root, items, title: 'Title' });
    expect(miniMenu.focused).toBe(play);
    expect(context.fillText.mock.calls.map(([label]) => label)).toEqual(expect.arrayContaining(['Title', 'Play']));
    press(down);
    expect(miniMenu.focused).toBe(credits);
    press(confirm);
    expect(credits.visits).toBe(2);
    miniMenu.focus(options);
    expect(miniMenu.focused).toBe(options);
    press(confirm);
    expect(options.onSelect).toHaveBeenCalledOnce();
    expect(unavailable.onSelect).not.toHaveBeenCalled();
  });

  it('suspends covered DOM controls and allows setting focus before showing them again', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const play = { label: 'Play', onSelect: vi.fn() };
    const options = { label: 'Options', onSelect: vi.fn() };
    const title = open({ root, items: [play, options] });
    const playButton = root.querySelector('button')!;
    const dialog = open({ root, items: [{ label: 'OK', onSelect: vi.fn() }] });

    expect(playButton.closest('[hidden][inert]')).not.toBeNull();
    playButton.click();
    expect(play.onSelect).not.toHaveBeenCalled();
    title.focus(options);
    dialog.dispose();
    expect(playButton.closest('[hidden], [inert]')).toBeNull();
    expect(root.querySelector('[data-gm-focus]')?.textContent).toBe('Options');
  });

  it('uses native DOM focus for confirm and restores that focus after a pointer opens a dialog', () => {
    const root = document.createElement('div');
    document.body.append(root);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const play = { label: 'Play', onSelect: vi.fn(), primary: true };
    const options = { label: 'Options', onSelect: vi.fn() };
    const title = open({ root, items: [play, options] });
    const optionsButton = root.querySelectorAll('button')[1]!;

    optionsButton.focus();
    expect(title.focused).toBe(options);
    expect(optionsButton.hasAttribute('data-gm-focus')).toBe(true);
    optionsButton.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true, cancelable: true }));
    expect(options.onSelect).toHaveBeenCalledOnce();
    expect(play.onSelect).not.toHaveBeenCalled();

    title.focus(play);
    options.onSelect.mockImplementation(() => {
      open({ root, items: [{ label: 'OK', onSelect: vi.fn() }] }).dispose();
    });
    optionsButton.click();
    expect(title.focused).toBe(options);
    expect(document.activeElement).toBe(optionsButton);
  });

  it('keeps a browser pad press from activating the Canvas menu it opened', () => {
    setMenuActionKinds({ menuMove: 'stick', accept: 'button', attack: 'button', cancel: 'button' });
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { index: 0, connected: true, buttons, axes: [0, 0] } as unknown as Gamepad;
    const { root: canvas, context } = miniCanvas();
    const onSelect = vi.fn();
    const root = document.createElement('div');
    const button = document.createElement('button');
    root.append(button);
    document.body.append(root);
    const title = createMenu({ root, getGamepads: () => [pad] });
    menus.push(title);
    button.addEventListener('click', () => open({ root: canvas, items: [{ label: 'Confirm', onSelect }] }));

    buttons[0]!.pressed = true;
    vi.advanceTimersByTime(20);
    expect(context.fillText).toHaveBeenCalledWith('Confirm', expect.any(Number), expect.any(Number));
    frame(confirm);
    expect(onSelect).not.toHaveBeenCalled();

    buttons[0]!.pressed = false;
    vi.advanceTimersByTime(20);
    buttons[0]!.pressed = true;
    vi.advanceTimersByTime(20);
    expect(onSelect).toHaveBeenCalledOnce();

    title.dispose();
    vi.advanceTimersByTime(20);
    expect(onSelect).toHaveBeenCalledOnce();
    buttons[0]!.pressed = false;
    vi.advanceTimersByTime(20);
    buttons[0]!.pressed = true;
    vi.advanceTimersByTime(20);
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('keeps browser keys and clicks from activating a legacy menu covered by Canvas', () => {
    const root = document.createElement('div');
    const button = document.createElement('button');
    root.append(button);
    document.body.append(root);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const domSelect = vi.fn();
    button.addEventListener('click', domSelect);
    menus.push(createMenu({ root }));
    const { root: canvas } = miniCanvas();
    const onSelect = vi.fn();
    const onBack = vi.fn();
    const menu = open({ root: canvas, items: [{ label: 'OK', onSelect }], onBack });
    const key = (type: string, code: string) =>
      button.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
    const click = () => button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(document.activeElement).toBe(button);
    expect(key('keydown', 'Enter')).toBe(false);
    expect(key('keydown', 'Escape')).toBe(true);
    expect(key('keyup', 'Space')).toBe(false);
    expect(click()).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
    expect(domSelect).not.toHaveBeenCalled();

    menu.dispose();
    expect(key('keydown', 'Enter')).toBe(false);
    expect(click()).toBe(true);
    expect(domSelect).toHaveBeenCalledTimes(2);
  });

  it('keeps a covered legacy form field from taking typing or submitting the form', () => {
    const form = document.createElement('form');
    const input = document.createElement('input');
    form.append(input);
    document.body.append(form);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    menus.push(createMenu({ root: form }));
    const { root } = miniCanvas();
    const menu = open({ root, items: [] });
    const key = (code: string) =>
      input.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));

    expect(document.activeElement).toBe(input);
    expect(key('Enter')).toBe(false);
    expect(key('KeyX')).toBe(false);
    expect(key('Tab')).toBe(true);

    menu.dispose();
    expect(key('Enter')).toBe(true);
    expect(key('KeyX')).toBe(true);
  });

  it('uses mapped host input on Canvas after a direct pad press opens it from DOM', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { index: 3, connected: true, buttons, axes: [0, 0] } as unknown as Gamepad;
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    const { root: canvas } = miniCanvas();
    const onSelect = vi.fn();
    const root = document.createElement('div');
    const button = document.createElement('button');
    root.append(button);
    document.body.append(root);
    menus.push(createMenu({ root }));
    const openCanvas = vi.fn(() => {
      const menu = open({ root: canvas, items: [{ label: 'Confirm', onSelect }] });
      onSelect.mockImplementation(() => menu.dispose());
    });
    button.addEventListener('click', openCanvas);

    buttons[0]!.pressed = true;
    vi.advanceTimersByTime(20);
    expect(openCanvas).toHaveBeenCalledOnce();
    frame(confirm);
    expect(onSelect).not.toHaveBeenCalled();
    buttons[0]!.pressed = false;
    vi.advanceTimersByTime(20);
    frame();

    buttons[2]!.pressed = true;
    vi.advanceTimersByTime(20);
    onSelect.mockImplementationOnce(() => undefined);
    frame(confirm);
    expect(onSelect).toHaveBeenCalledOnce();
    buttons[2]!.pressed = false;
    vi.advanceTimersByTime(20);
    frame();

    buttons[0]!.pressed = true;
    vi.advanceTimersByTime(20);
    frame(confirm, false);
    frame(confirm);
    expect(onSelect).toHaveBeenCalledOnce();

    buttons[0]!.pressed = false;
    vi.advanceTimersByTime(20);
    frame();
    buttons[0]!.pressed = true;
    frame(confirm);
    expect(onSelect).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(20);
    expect(openCanvas).toHaveBeenCalledOnce();
  });

  it('suppresses a remapped opener while accepting another pad on the Canvas menu', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const buttons = [{ pressed: false }];
    const opener = { index: 3, connected: true, buttons, axes: [0, 0] } as unknown as Gamepad;
    const root = document.createElement('div');
    const button = document.createElement('button');
    root.append(button);
    document.body.append(root);
    menus.push(createMenu({ root, getGamepads: () => [opener] }));
    const { root: canvas } = miniCanvas();
    const onSelect = vi.fn();
    const onBack = vi.fn();
    button.addEventListener('click', () => open({ root: canvas, items: [{ label: 'OK', onSelect }], onBack }));
    const sendPad = (playerIndex: number, deviceIndex: number, actions: ActionFrame['actions']) => {
      deliverMenuFrame({
        source: 'gamepad',
        playerIndex,
        tick: 0,
        browserGamepad: { deviceIndex, bindings: { cancel: 'a', accept: 'b' } },
        actions,
      });
    };

    buttons[0]!.pressed = true;
    vi.advanceTimersByTime(20);

    // The host can map the DOM's A button to Back and assign it a different player index.
    sendPad(0, 3, back);
    expect(onBack).not.toHaveBeenCalled();
    sendPad(1, 5, confirm);
    expect(onSelect).toHaveBeenCalledOnce();
    sendPad(0, 3, { ...back, ...confirm });
    expect(onSelect).toHaveBeenCalledTimes(2);

    buttons[0]!.pressed = false;
    vi.advanceTimersByTime(20);
    sendPad(0, 3, {});
    buttons[0]!.pressed = true;
    vi.advanceTimersByTime(20);
    sendPad(0, 3, back);
    expect(onBack).toHaveBeenCalledOnce();
  });

  it.each(['asynchronous selection', 'Canvas replacement', 'two direct pads'])(
    'keeps the opening DOM press suppressed through %s',
    async (transition) => {
      vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      const now = vi.spyOn(performance, 'now').mockReturnValue(10);
      const buttons = [{ pressed: false }];
      const otherButtons = [{ pressed: false }, { pressed: false }];
      const pads = [
        { index: 3, connected: true, buttons, axes: [0, 0] },
        { index: 5, connected: true, buttons: otherButtons, axes: [0, 0] },
      ] as unknown as Gamepad[];
      const root = document.createElement('div');
      const button = document.createElement('button');
      root.append(button);
      document.body.append(root);
      const onDomBack = vi.fn();
      const title = createMenu({ root, getGamepads: () => pads, onBack: onDomBack });
      menus.push(title);
      const { root: canvas } = miniCanvas();
      const onBack = vi.fn();
      const openTarget = vi.fn(() => open({ root: canvas, items: [], onBack }));
      button.addEventListener('click', () => {
        if (transition !== 'Canvas replacement') {
          void Promise.resolve().then(() => {
            title.dispose();
            openTarget();
          });
          return;
        }
        title.dispose();
        const first = open({
          root: canvas,
          items: [
            {
              label: 'Continue',
              onSelect: () => {
                first.dispose();
                openTarget();
              },
            },
          ],
        });
      });
      const sendPad = (playerIndex: number, actions: ActionFrame['actions']) =>
        deliverMenuFrame({
          source: 'gamepad',
          playerIndex,
          tick: 0,
          browserGamepad: {
            deviceIndex: pads[playerIndex]!.index,
            bindings: { cancel: 'a', accept: 'b' },
            sampledAt: performance.timeOrigin + performance.now(),
          },
          actions,
        });

      sendPad(1, { accept: false });
      buttons[0]!.pressed = true;
      otherButtons[1]!.pressed = transition === 'two direct pads';
      vi.advanceTimersByTime(20);
      await Promise.resolve();
      if (transition === 'two direct pads') expect(onDomBack).toHaveBeenCalledOnce();
      if (transition === 'Canvas replacement') sendPad(1, confirm);
      expect(openTarget).toHaveBeenCalledOnce();

      sendPad(0, back);
      expect(onBack).not.toHaveBeenCalled();
      sendPad(0, { cancel: false });
      sendPad(1, { accept: false });
      now.mockReturnValue(20);
      sendPad(0, back);
      expect(onBack).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { transition: 'stack', confirmBinding: 'a', backBinding: 'b', backIndex: 1 },
    { transition: 'replace', confirmBinding: 'a', backBinding: 'b', backIndex: 1 },
    { transition: 'stack', confirmBinding: 'a', backBinding: 'x', backIndex: 2 },
    { transition: 'replace', confirmBinding: 'a', backBinding: 'x', backIndex: 2 },
    { transition: 'stack', confirmBinding: 'south', backBinding: 'west', backIndex: 2 },
    { transition: 'replace', confirmBinding: 'south', backBinding: 'down', backIndex: 13 },
  ])(
    'suppresses the full opening pad sample with Back on $backBinding ($transition)',
    ({ transition, confirmBinding, backBinding, backIndex }) => {
      vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      const buttons = Array.from({ length: 16 }, () => ({ pressed: false }));
      const axes = [0, 0, 0, 0];
      const pad = { index: 3, connected: true, buttons, axes } as unknown as Gamepad;
      const root = document.createElement('div');
      const button = document.createElement('button');
      root.append(button);
      document.body.append(root);
      const title = createMenu({ root, getGamepads: () => [pad] });
      menus.push(title);
      const { root: canvas } = miniCanvas();
      const onSelect = vi.fn();
      const onBack = vi.fn();
      const first = { label: 'OK', onSelect };
      const second = { label: 'Other', onSelect: vi.fn() };
      let menu: ReturnType<typeof open>;
      button.addEventListener('click', () => {
        if (transition === 'replace') title.dispose();
        menu = open({ root: canvas, items: [first, second], onBack });
      });
      const sendPad = (actions: ActionFrame['actions']) =>
        deliverMenuFrame({
          source: 'gamepad',
          playerIndex: 0,
          tick: 0,
          browserGamepad: {
            deviceIndex: 3,
            bindings: { accept: confirmBinding, cancel: backBinding, menuMove: 'rightStick' },
          },
          actions,
        });

      buttons[0]!.pressed = buttons[backIndex]!.pressed = true;
      axes[3] = 1;
      vi.advanceTimersByTime(20);
      sendPad({ ...confirm, ...back });
      sendPad({ ...confirm, ...back, ...down });
      expect(onSelect).not.toHaveBeenCalled();
      expect(onBack).not.toHaveBeenCalled();
      expect(menu!.focused).toBe(first);

      buttons[backIndex]!.pressed = false;
      axes[3] = 0;
      vi.advanceTimersByTime(20);
      sendPad({ ...confirm, cancel: false, menuMove: { x: 0, y: 0 } });
      axes[3] = 1;
      vi.advanceTimersByTime(20);
      sendPad({ ...confirm, ...down });
      expect(menu!.focused).toBe(second);
      buttons[backIndex]!.pressed = true;
      vi.advanceTimersByTime(20);
      sendPad({ ...confirm, ...back });
      expect(onBack).toHaveBeenCalledOnce();
      expect(onSelect).not.toHaveBeenCalled();
    },
  );

  it.each([
    { binding: 'leftStick', buttonIndex: 13 },
    { binding: 'faceDiamond', buttonIndex: 0 },
  ])('suppresses opening direction from $binding until released', ({ binding, buttonIndex }) => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(performance, 'now').mockReturnValue(10);
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false }));
    const pad = { index: 3, connected: true, buttons, axes: [0, 0] } as unknown as Gamepad;
    const root = document.createElement('div');
    const button = document.createElement('button');
    root.append(button);
    document.body.append(root);
    const title = createMenu({ root, getGamepads: () => [pad] });
    menus.push(title);
    const { root: canvas } = miniCanvas();
    const first = { label: 'First', onSelect: vi.fn() };
    const second = { label: 'Second', onSelect: vi.fn() };
    let menu: ReturnType<typeof open>;
    button.addEventListener('click', () => {
      title.dispose();
      menu = open({ root: canvas, items: [first, second] });
    });
    const sendMove = (tick: number, y: number) =>
      deliverMenuFrame({
        source: 'gamepad',
        playerIndex: 0,
        tick,
        browserGamepad: {
          deviceIndex: 3,
          bindings: { accept: 'east', menuMove: binding },
          sampledAt: performance.timeOrigin + tick,
        },
        actions: { accept: false, menuMove: { x: 0, y } },
      });

    buttons[0]!.pressed = buttons[buttonIndex]!.pressed = true;
    vi.advanceTimersByTime(20);
    sendMove(15, 1);
    expect(menu!.focused).toBe(first);

    buttons[0]!.pressed = buttons[buttonIndex]!.pressed = false;
    sendMove(30, 0);
    buttons[buttonIndex]!.pressed = true;
    sendMove(40, 1);
    expect(menu!.focused).toBe(second);
  });

  it('keeps an opening button held when a frame from the previous mapping does not report it', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const buttons = [{ pressed: false }];
    const pad = { index: 3, connected: true, buttons, axes: [0, 0] } as unknown as Gamepad;
    const root = document.createElement('div');
    const button = document.createElement('button');
    root.append(button);
    document.body.append(root);
    const title = createMenu({ root, getGamepads: () => [pad] });
    menus.push(title);
    const { root: canvas } = miniCanvas();
    const onSelect = vi.fn();
    button.addEventListener('click', () => {
      title.dispose();
      open({ root: canvas, items: [{ label: 'OK', onSelect }] });
    });
    const sendPad = (binding: string, accept: boolean) =>
      deliverMenuFrame({
        source: 'gamepad',
        playerIndex: 0,
        tick: 0,
        browserGamepad: { deviceIndex: 3, bindings: { accept: binding } },
        actions: { accept },
      });

    buttons[0]!.pressed = true;
    vi.advanceTimersByTime(20);
    sendPad('x', false);
    sendPad('a', true);
    expect(onSelect).not.toHaveBeenCalled();

    sendPad('a', false);
    sendPad('a', true);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('suppresses a queued host copy of the opener after the direct reader sees a release', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const now = vi.spyOn(performance, 'now').mockReturnValue(10);
    const buttons = [{ pressed: false }];
    const pad = { index: 3, connected: true, buttons, axes: [0, 0] } as unknown as Gamepad;
    const root = document.createElement('div');
    const button = document.createElement('button');
    root.append(button);
    document.body.append(root);
    menus.push(createMenu({ root, getGamepads: () => [pad] }));
    const { root: canvas } = miniCanvas();
    const onSelect = vi.fn();
    const onBack = vi.fn();
    button.addEventListener('click', () => open({ root: canvas, items: [{ label: 'OK', onSelect }], onBack }));
    const sendPad = (time: number, actions: ActionFrame['actions']) => {
      const browserGamepad = {
        deviceIndex: 3,
        bindings: { accept: 'a', cancel: 'x' },
        sampledAt: performance.timeOrigin + time,
      };
      deliverMenuFrame({ source: 'gamepad', playerIndex: 0, tick: time, browserGamepad, actions });
    };

    buttons[0]!.pressed = true;
    vi.advanceTimersByTime(20);
    now.mockReturnValue(30);
    buttons[0]!.pressed = false;
    vi.advanceTimersByTime(20);
    sendPad(5, back);
    sendPad(20, confirm);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();

    // Only the direct reader saw the release before this new host sample.
    buttons[0]!.pressed = true;
    sendPad(40, confirm);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('uses host input again after the last covered DOM menu is disposed', () => {
    const root = document.createElement('div');
    document.body.append(root);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const title = createMenu({ root, getGamepads: () => [] });
    menus.push(title);
    frame(confirm);
    const { root: canvas } = miniCanvas();
    const onSelect = vi.fn();
    open({ root: canvas, items: [{ label: 'Confirm', onSelect }] });

    title.dispose();
    frame(confirm);
    expect(onSelect).not.toHaveBeenCalled();
    press(confirm);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('keeps the captured label and enabled state aligned when a Mini menu redraws', () => {
    noDom();
    const { root, context } = miniCanvas();
    const play = { label: 'Play', onSelect: vi.fn(), disabled: false };
    const options = { label: 'Options', onSelect: vi.fn() };
    const menu = open({ root, items: [play, options] });

    play.label = 'Unavailable';
    play.disabled = true;
    context.fillText.mockClear();
    const alphas = new Map<string, number>();
    context.fillText.mockImplementation((label) => {
      alphas.set(label, context.globalAlpha);
    });
    menu.focus(options);
    expect(context.fillText).toHaveBeenCalledWith('Play', expect.any(Number), expect.any(Number));
    expect(context.fillText).not.toHaveBeenCalledWith('Unavailable', expect.any(Number), expect.any(Number));
    expect(alphas.get('Play')).toBe(1);
    menu.focus(play);
    press(confirm);
    expect(play.onSelect).toHaveBeenCalledOnce();
  });

  it('repaints a resumed Mini menu with the font selected when it opened', () => {
    noDom();
    const { root, context } = miniCanvas();
    const fonts: string[] = [];
    let savedFont = context.font;
    context.save.mockImplementation(() => {
      savedFont = context.font;
    });
    context.restore.mockImplementation(() => {
      context.font = savedFont;
    });
    context.fillText.mockImplementation(() => {
      fonts.push(context.font);
    });

    open({ root, items: [{ label: 'Play', onSelect: vi.fn() }] });
    context.font = '16px test';
    const dialog = open({ root, items: [{ label: 'OK', onSelect: vi.fn() }], onBack: () => dialog.dispose() });
    press(back);

    expect(fonts).toEqual(['8px test', '16px test', '8px test']);
    expect(context.font).toBe('16px test');
  });

  it('spaces the title and rows for a scaled Mini bitmap font', () => {
    noDom();
    const { root, context } = miniCanvas();
    context.font = '32px test';
    const items = ['A', 'B'].map((label) => ({ label, onSelect: vi.fn() }));

    open({ root, title: 'Menu', items });

    const [[, , title], [, , first], [, , second]] = context.fillText.mock.calls;
    expect(first - title).toBeGreaterThanOrEqual(32);
    expect(second - first).toBeGreaterThanOrEqual(32);
    expect(context.fillRect.mock.calls.slice(1).map(([, , , height]) => height)).toEqual([32, 32]);
  });

  it('rejects duplicate item references before rendering on either backend', () => {
    const dom = document.createElement('div');
    const { root, context } = miniCanvas();
    const item = { label: 'Play', onSelect: vi.fn() };
    const items = [item, item];

    expect(() => open({ root: dom, items })).toThrow(/unique item/);
    expect(() => open({ root, items })).toThrow(/unique item/);
    expect(dom.childElementCount).toBe(0);
    expect(context.fillRect).not.toHaveBeenCalled();
  });

  it('restores focus across stacked Mini screens and waits for a fresh press when input was held', () => {
    const { root } = miniCanvas();
    noDom();
    const accept = vi.fn();
    const yes = { label: 'Yes', onSelect: accept };
    const play = { label: 'Play', onSelect: vi.fn(), primary: true };
    const options = {
      label: 'Options',
      onSelect: () => {
        const dialog = open({ root, items: [yes], title: 'Confirm', onBack: () => dialog.dispose() });
      },
    };

    frame(confirm);
    const title = open({ root, items: [play, options], rootScreen: true });
    frame(confirm);
    expect(play.onSelect).not.toHaveBeenCalled();

    press(down);
    expect(title.focused).toBe(options);
    press(confirm);
    frame(confirm);
    expect(accept).not.toHaveBeenCalled();
    frame();
    frame(confirm, false);
    frame(confirm);
    expect(accept).not.toHaveBeenCalled();
    press(confirm);
    expect(accept).toHaveBeenCalledOnce();

    press(back);
    expect(title.focused).toBe(options);
    press({ menuMove: { x: 0, y: -1 } });
    expect(title.focused).toBe(play);
    press(confirm);
    expect(play.onSelect).toHaveBeenCalledOnce();
  });

  it('uses Back without activating an item in a back-only control set', () => {
    noDom();
    setMenuControlInputs({
      actions: { cancel: 'button' },
      controls: {
        menu: { layout: 'tap', buttons: [{ action: 'cancel', icon: 'back', label: 'Back', behavior: 'tap' }] },
      },
    });
    setMenuControlLayout('menu');
    const { root } = miniCanvas();
    const onSelect = vi.fn();
    const onBack = vi.fn();
    open({ root, items: [{ label: 'View', onSelect }], onBack });

    press(back);

    expect(onBack).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('keeps the focused row on screen when the Mini menu scrolls', () => {
    noDom();
    const { root, context } = miniCanvas();
    const items = Array.from({ length: 24 }, (_, index) => ({ label: `Option ${index + 1}`, onSelect: vi.fn() }));
    const menu = open({ root, items });
    const last = items.at(-1)!;
    expect(context.fillText.mock.calls.some(([label]) => label === last.label)).toBe(false);

    context.fillText.mockClear();
    menu.focus(last);
    expect(menu.focused).toBe(last);
    const row = context.fillText.mock.calls.find(([label]) => label === last.label);
    expect(row).toBeDefined();
    expect(row![2]).toBeGreaterThanOrEqual(0);
    expect(row![2]).toBeLessThan(root.height);
    press(confirm);
    expect(last.onSelect).toHaveBeenCalledOnce();
  });

  it('restores the previous Mini menu when a new screen throws during its first draw', () => {
    noDom();
    const { root, context } = miniCanvas();
    const play = { label: 'Play', onSelect: vi.fn() };
    const title = open({ root, items: [play] });
    const error = new Error('missing bitmap font');
    context.fillText.mockClear();
    context.fillText.mockImplementationOnce(() => {
      throw error;
    });

    expect(() => open({ root, items: [{ label: 'Yes', onSelect: vi.fn() }] })).toThrow(error);
    expect(title.focused).toBe(play);
    expect(context.fillText.mock.lastCall?.[0]).toBe('Play');
    press(confirm);
    expect(play.onSelect).toHaveBeenCalledOnce();
  });
});
