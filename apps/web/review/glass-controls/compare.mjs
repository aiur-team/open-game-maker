import sharp from 'sharp';
import { readdir, mkdir } from 'node:fs/promises';
import path from 'node:path';

const refs = 'assets-local/review/glass-refs-20261129';
const output = 'assets-local/review/glass-1578-coded-mock';
await mkdir(output, { recursive: true });
for (const name of (await readdir(refs)).sort()) {
  const theme = name.startsWith('dark-') ? 'dark' : 'light';
  const source = sharp(path.join(refs, name));
  const { width, height } = await source.metadata();
  const reference = await source
    .resize({ width: width > height ? 800 : 320 })
    .png()
    .toBuffer();
  const refSize = await sharp(reference).metadata();
  // Crop the controls from the phone render, then enlarge uniformly for readable details.
  const mock = await sharp(path.join(process.env.TMPDIR, `glass-${theme}.png`))
    .extract({ left: 0, top: 0, width: 780, height: 600 })
    .resize({ width: 1560 })
    .png()
    .toBuffer();
  const left = 20;
  const mockLeft = refSize.width + 60;
  await sharp({
    create: {
      width: mockLeft + 1560 + 20,
      height: Math.max(refSize.height + 40, 1240),
      channels: 3,
      background: '#eeeeee',
    },
  })
    .composite([
      { input: reference, left, top: 20 },
      { input: mock, left: mockLeft, top: 20 },
    ])
    .jpeg({ quality: 92 })
    .toFile(path.join(output, `${path.parse(name).name}-comparison.jpg`));
}
