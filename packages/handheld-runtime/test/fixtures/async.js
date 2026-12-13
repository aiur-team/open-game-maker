globalThis.state = { n: 0, jobs: 0 };
async function frame() {
  queueMicrotask(() => {
    state.jobs += 1;
  });
  await Promise.resolve();
  state.n += 1;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
