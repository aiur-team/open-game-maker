/** Runs in a browser realm so the host's regular GamepadPoller sees a standard physical-device snapshot. */
export function exposeStandardPad({
  buttons,
  axes,
  topOnly = false,
}: {
  buttons: readonly number[];
  axes: readonly number[];
  /** A frame then reads no controller, as in a browser that does not show it to frames. */
  topOnly?: boolean;
}): void {
  if (topOnly && window !== window.top) {
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [null, null, null, null] });
    return;
  }
  const pad = {
    id: 'QA standard gamepad',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: performance.now(),
    axes: Array.from({ length: 4 }, (_, i) => axes[i] ?? 0),
    buttons: Array.from({ length: 17 }, (_, i) => ({
      pressed: buttons.includes(i),
      touched: buttons.includes(i),
      value: buttons.includes(i) ? 1 : 0,
    })),
    vibrationActuator: null,
  };
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad, null, null, null] });
}
