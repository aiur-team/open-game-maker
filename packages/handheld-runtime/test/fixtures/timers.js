globalThis.state = [];
const record = (label) => state.push([label, performance.now()]);
setTimeout(() => record('a'), 0);
setTimeout(() => record('b'), 16);
const canceled = setTimeout(() => record('canceled'), 16);
clearTimeout(canceled);
const interval = setInterval(() => {
  record('c');
  if (state.length === 4) clearInterval(interval);
}, 50);
