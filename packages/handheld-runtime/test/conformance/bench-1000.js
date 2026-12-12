'use strict';

(async () => {
  const ctx = ogm.canvas.getContext('2d');
  const atlas = await ogm.loadImage('assets/atlas-256.png');
  ctx.fillStyle = '#182736';

  let frames = 0;
  function draw() {
    ctx.fillRect(0, 0, 320, 240);
    for (let i = 0; i < 1000; i++) {
      const cell = i + frames;
      ctx.drawImage(atlas, (cell & 15) * 16, ((cell >> 4) & 15) * 16, 16, 16, (i * 13) % 305, (i * 17) % 225, 16, 16);
    }
    if (++frames < 60) requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
})();
