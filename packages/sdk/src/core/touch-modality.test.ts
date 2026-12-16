import { expect, it, vi } from 'vitest';

import { SdkHostApi } from './host-api.js';

it('reports game-frame touch presses and removes the listener on disposal', () => {
  const send = vi.fn();
  const host = new SdkHostApi(send, vi.fn());
  send.mockClear();
  document.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' }));
  expect(send).not.toHaveBeenCalled();
  document.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }));
  expect(send).not.toHaveBeenCalled();
  host.setCapabilities(['host.inputModality']);
  Reflect.set(window, '__ogmTouchObserverV1', true);
  document.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }));
  expect(send).not.toHaveBeenCalled();
  Reflect.deleteProperty(window, '__ogmTouchObserverV1');
  document.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }));
  expect(send).toHaveBeenCalledExactlyOnceWith('input.modality', { kind: 'touch' });
  document.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' }));
  expect(send).toHaveBeenLastCalledWith('input.modality', { kind: 'other' });
  document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
  expect(send).toHaveBeenLastCalledWith('input.modality', { kind: 'other' });
  host.dispose();
  document.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }));
  expect(send).toHaveBeenCalledTimes(3);
});
