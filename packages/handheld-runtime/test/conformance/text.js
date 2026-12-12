'use strict';

(async () => {
  const ctx = ogm.canvas.getContext('2d');
  const atlasPath = 'assets/ogm-pixel-8.png';
  const atlas = await ogm.loadImage(atlasPath);
  ogm.registerBitmapFont(
    {
      family: 'ogm-pixel-8',
      size: 8,
      lineHeight: 9,
      ascent: 7,
      atlas: atlasPath,
      glyphs: {
        H: [0, 0, 5, 7, 0, 0, 6],
        i: [6, 0, 3, 7, 1, 0, 5],
        '?': [12, 0, 5, 7, 0, 0, 6],
        '☆': [18, 0, 5, 7, -1, 1, 6],
        ' ': [0, 0, 0, 0, 0, 0, 4],
      },
    },
    atlas,
  );
  if (ctx.font !== '8px ogm-pixel-8') throw new Error('The first registered font was not selected');

  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'top';
  ctx.fillText('Hi', 0, 0);
  ctx.fillStyle = '#45dfc0';
  ctx.fillText('Hi ☆ ☃', 10, 20);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Hi', 120, 50);
  ctx.save();
  ctx.translate(220, 20);
  ctx.scale(-1, 1);
  ctx.font = '24px ogm-pixel-8';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'right';
  ctx.fillStyle = '#e89021';
  ctx.fillText('Hi ☆', 5, 102);
  ctx.restore();
  if (ctx.font !== '8px ogm-pixel-8' || ctx.textAlign !== 'center' || ctx.textBaseline !== 'middle') {
    throw new Error('Canvas restore did not restore text state');
  }
  ctx.fillText('Hi', 200, 120);
})();
