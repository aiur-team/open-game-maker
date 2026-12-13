const iterations = 2000;
const work = [];

globalThis.tick = () => {
  for (let i = 0; i < iterations; i++) work.push(i * 1.5);
  work.length = 0;
};
