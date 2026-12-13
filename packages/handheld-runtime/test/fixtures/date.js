globalThis.tick = (tick) => {
  if (tick === 60) globalThis.state = [Date.now(), +new Date(), Date() === new Date().toString()];
};
