globalThis.state = [];
setTimeout(function step() {
  state.push(ogm.tick);
  if (state.length < 3) setTimeout(step, 0);
}, 0);
