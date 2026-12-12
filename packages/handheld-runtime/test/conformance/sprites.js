'use strict';

(async () => {
  const ctx = ogm.canvas.getContext('2d');
  const atlas = await ogm.loadImage('assets/atlas-256.png');
  const font = await ogm.loadImage('assets/ogm-pixel-8.png');
  if (atlas.width !== 256 || atlas.height !== 256) throw new Error('Unexpected atlas dimensions');

  ctx.fillStyle = '#123456';
  ctx.fillRect(0, 0, 320, 240);
  ctx.drawImage(font, -3, -2);
  ctx.drawImage(font, 80, 4, font.width * 2, font.height * 3);
  ctx.drawImage(atlas, 0, 0, 16, 16, -8, 58, 32, 48);
  ctx.drawImage(atlas, 0, 0, 16, 16, 84, 102, -48, -32);
  ctx.drawImage(atlas, 16, 16, -16, -16, 100, 65, 48, 32);
  ctx.drawImage(atlas, -4, -2, 16, 16, 140, 116, 32, 32);

  ctx.save();
  ctx.translate(288, 118);
  ctx.scale(-2, 2);
  ctx.drawImage(atlas, 0, 0, 16, 16, -8, -4, 16, 16);
  ctx.save();
  ctx.translate(28, 21);
  ctx.scale(-1, -1);
  ctx.drawImage(atlas, 0, 0, 16, 16, -6, -6, 16, 16);
  ctx.restore();
  ctx.drawImage(atlas, 0, 0, 16, 16, 27, 6, 32, 32);
  ctx.restore();
  ctx.drawImage(atlas, 0, 0, 16, 16, 283, 219, 48, 32);

  atlas.close();
  font.close();
  if (atlas.width !== 0 || atlas.height !== 0) throw new Error('A closed bitmap still has dimensions');
})();
