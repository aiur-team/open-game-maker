globalThis.state = [];
globalThis.tick = () => {
  const [pad, ...unused] = navigator.getGamepads();
  state.push({
    buttons: pad.buttons.flatMap((button, index) => {
      if (button.pressed !== button.touched || Number(button.pressed) !== button.value)
        throw new Error('inconsistent button state');
      return button.pressed ? [index] : [];
    }),
    standard: pad.mapping === 'standard' && pad.index === 0 && pad.connected,
    axes: pad.axes.length === 4 && pad.axes.every((axis) => axis === 0),
    unused: unused.length === 3 && unused.every((slot) => slot === null),
    timestamp: pad.timestamp,
    id: pad.id,
    testApi: '__test' in ogm,
  });
};
