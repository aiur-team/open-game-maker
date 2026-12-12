'use strict';

(() => {
  const { canvas } = ogm;
  const ctx = canvas.getContext('2d');
  if (canvas.width !== 320 || canvas.height !== 240 || ctx !== canvas.getContext('2d')) {
    throw new Error('The native and browser hosts must supply one 320x240 canvas');
  }
  if (ctx.fillStyle !== '#000000' || ctx.globalAlpha !== 1 || ctx.imageSmoothingEnabled !== false) {
    throw new Error('Unexpected initial canvas state');
  }

  ctx.fillStyle = '#f00';
  ctx.fillRect(0, 0, 4, 4);
  ctx.fillStyle = 'rgb(20, 343, 160)';
  ctx.fillRect(-12, 8, 64, 35);
  ctx.fillStyle = '#ed9c41ff';
  ctx.fillRect(104, 48, -70, -32);
  ctx.clearRect(20, 61, 40, -24);

  ctx.restore();
  ctx.save();
  ctx.translate(110, 70);
  ctx.scale(3, 2);
  ctx.fillStyle = '#5520c0';
  ctx.fillRect(-8, 5, 31, 26);
  ctx.save();
  ctx.scale(-1, 1);
  ctx.translate(12, 0);
  ctx.fillStyle = '#ace';
  ctx.fillRect(-10, 12, 19, 14);
  ctx.clearRect(-8, 15, 5, 5);
  ctx.restore();
  ctx.fillRect(10, 40, 11, 8);
  ctx.restore();
  ctx.fillRect(310, 230, 25, 25);

  ctx.save();
  ctx.scale(0, 2);
  ctx.fillRect(0, 0, 320, 240);
  ctx.clearRect(0, 0, 320, 240);
  ctx.restore();
})();
