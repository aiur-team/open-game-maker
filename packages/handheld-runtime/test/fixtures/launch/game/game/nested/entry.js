if (globalThis.state) throw new Error('entry started twice');
if (typeof hostData === 'undefined') throw new Error('host did not run first');
globalThis.state = { replay: ogm.replayRecord.meta.seed, logical: ogm.logical, frames: [] };
globalThis.tick = () => {
  state.frames.push(navigator.getGamepads()[0].buttons.every((button) => !button.pressed));
};
hostData.then((data) => {
  state.root = data.label;
});
