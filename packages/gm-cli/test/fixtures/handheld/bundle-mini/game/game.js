globalThis.state = { tick: 0 };
globalThis.tick = function (tick) {
  globalThis.state.tick = tick + 1;
};
