export {};
globalThis.state = { n: await Promise.resolve(0) };
function frame() {
  state.n += 1;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
