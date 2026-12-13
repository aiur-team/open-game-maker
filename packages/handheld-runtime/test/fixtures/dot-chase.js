const { clear, fill } = ogm.__test;
const game = { x: 300, y: 220, score: 0, seed: 1 };
globalThis.state = game;

const trail = [];
globalThis.tick = (tick) => {
  const { buttons } = navigator.getGamepads()[0];
  game.x += Number(buttons[15].pressed) - Number(buttons[14].pressed);
  game.y += Number(buttons[13].pressed) - Number(buttons[12].pressed);
  game.seed = (Math.imul(game.seed, 1664525) + 1013904223) >>> 0;
  if ((tick + 1) % 20 === 0) {
    game.score += 1;
    trail.push([game.x, game.y]);
  }

  clear(0x111824);
  for (let y = 20; y < 480; y += 20) {
    for (let x = 20; x < 640; x += 20) fill(x, y, 2, 2, 0x273449);
  }
  for (let i = 0; i < game.score; i += 1) fill(24 + i * 12, 20, 8, 6, 0xffc857);
  for (const [x, y] of trail) fill(x - 2, y - 2, 5, 5, 0x299b91);
  fill(game.x - 5, game.y - 5, 11, 11, 0x79ebcb);
};
