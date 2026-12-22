import { HOST_BUTTONS, profileFor, type GameFrame } from '@gm/host';

/** Capture fresh pause-button edges while gameplay input is suspended. */
export function capturePointerResume(frame: GameFrame, resume: () => void): () => void {
  const previous = new Map<number, number[]>();
  const onConnectionChange = (event: GamepadEvent) => {
    previous.delete(event.gamepad.index);
  };
  window.addEventListener('gamepadconnected', onConnectionChange);
  window.addEventListener('gamepaddisconnected', onConnectionChange);
  const release = frame.gamepads.captureSnapshots(({ deviceIndex, buttons }, armed) => {
    const before = previous.get(deviceIndex);
    previous.set(deviceIndex, buttons);
    if (!armed || !before) return;
    const { pause, home } = profileFor(frame.gamepads.primaryPadId() ?? '').system;
    const indexes = [HOST_BUTTONS.indexOf(pause), ...(home === 'menu' ? [HOST_BUTTONS.indexOf('menu')] : [])];
    if (indexes.some((index) => (buttons[index] ?? 0) > 0.5 && (before[index] ?? 0) <= 0.5)) resume();
  });
  return () => {
    window.removeEventListener('gamepadconnected', onConnectionChange);
    window.removeEventListener('gamepaddisconnected', onConnectionChange);
    release();
  };
}
