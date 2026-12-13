globalThis.state = { calls: 0, lastTs: null };
const canceled = requestAnimationFrame(() => {
  throw new Error('canceled callback ran');
});
cancelAnimationFrame(canceled);
function frame(now) {
  state.calls += 1;
  state.lastTs = now;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
