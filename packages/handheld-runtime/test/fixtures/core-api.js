function tick(t) {
  const [pad] = navigator.getGamepads();
  queueMicrotask(() => {
    globalThis.result = ogm.testBinding + t + Number(pad.buttons[0].pressed);
  });
}
