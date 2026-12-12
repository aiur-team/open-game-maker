'use strict';

(async () => {
  const ctx = ogm.canvas.getContext('2d');
  const atlas = await ogm.loadImage('assets/atlas-256.png');
  ctx.fillStyle = '#16304e';
  ctx.fillRect(0, 0, 320, 100);
  ctx.fillStyle = '#fff';
  for (let i = 0; i < 5; i++) {
    ctx.globalAlpha = i / 4;
    ctx.fillRect(8 + i * 62, 8, 56, 84);
    ctx.fillRect(8 + i * 62, 108, 56, 20);
    ctx.drawImage(atlas, 16, 0, 16, 16, 8 + i * 62, 136, 48, 48);
  }

  ctx.globalAlpha = 0.5;
  for (const invalid of [-1, 2, NaN, Infinity, '1']) ctx.globalAlpha = invalid;
  if (ctx.globalAlpha !== 0.5) throw new Error('Invalid alpha changed the current drawing state');
  ctx.fillStyle = 'rgba(31, 152, 234, .5)';
  ctx.fillRect(8, 196, 120, 30);
  ctx.fillStyle = '#e7567799';
  ctx.fillRect(70, 208, 120, 30);
  ctx.clearRect(220, 155, 20, 20);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#ddf';
  ctx.fillRect(182, 195, 133, 11);
  ctx.restore();
  ctx.fillRect(182, 213, 133, 11);

  ogm.registerBitmapFont(
    {
      family: 'translucent-mask',
      size: 16,
      lineHeight: 16,
      ascent: 16,
      atlas: 'assets/atlas-256.png',
      glyphs: { A: [16, 0, 16, 16, 0, 0, 16] },
    },
    atlas,
  );
  ctx.textBaseline = 'top';
  ctx.fillText('A A', 233, 190);
  atlas.close();
})();
