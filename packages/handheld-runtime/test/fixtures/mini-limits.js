'use strict';

(async () => {
  const ctx = ogm.canvas.getContext('2d');
  function checkError(call, message) {
    return Promise.resolve()
      .then(call)
      .then(
        () => {
          throw new Error(`Expected RangeError: ${message}`);
        },
        (error) => {
          if (!(error instanceof RangeError) || error.message !== message) throw error;
        },
      );
  }
  for (let i = 0; i < 32; i++) ctx.save();
  await checkError(() => ctx.save(), 'mini subset: save() depth 32 exceeded');
  for (let i = 0; i < 32; i++) ctx.restore();
  ctx.save();
  ctx.restore();

  if (ogm.__imageBytes() !== 0) throw new Error('Unexpected initial decoded image bytes');
  const initial = await ogm.loadImage('atlas-256.png');
  if (ogm.__imageBytes() !== 256 * 1024) throw new Error('Decoded image bytes were not charged');
  await checkError(
    () => ogm.loadImage('atlas-256.png'),
    'mini subset: image memory limit exceeded loading atlas-256.png',
  );
  initial.close();
  initial.close();
  if (ogm.__imageBytes() !== 0) throw new Error('Closing the image did not release exactly its bytes');
  const next = await ogm.loadImage('atlas-256.png');
  ctx.drawImage(next, 0, 0);
  next.close();
})();
