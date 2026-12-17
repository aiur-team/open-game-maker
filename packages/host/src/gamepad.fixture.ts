export function pad(index: number, buttons: number[], axes = [0, 0, 0, 0]): Gamepad {
  return {
    id: `pad-${index}`,
    index,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    axes,
    buttons: Array.from({ length: 17 }, (_, button) => ({
      pressed: (buttons[button] ?? 0) > 0.5,
      touched: (buttons[button] ?? 0) > 0,
      value: buttons[button] ?? 0,
    })),
    vibrationActuator: null,
  } as unknown as Gamepad;
}

export function padWithDpad(up: number, down = 0, left = 0): Gamepad {
  const buttons = Array<number>(15).fill(0);
  buttons[12] = up;
  buttons[13] = down;
  buttons[14] = left;
  return pad(0, buttons);
}
