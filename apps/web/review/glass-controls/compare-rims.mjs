import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import sharp from 'sharp';

const [references, before, after, output] = process.argv.slice(2);
if (!references || !before || !after || !output) {
  throw new Error(
    'Usage: node compare-rims.mjs <reference-crops> <before-captures> <after-captures> <output-directory>',
  );
}

const [beforeManifest, afterManifest] = await Promise.all(
  [before, after].map(async (directory) => JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'))),
);
const { backdrops: beforeBackdrops, themedClipOrigins: beforeOrigins } = beforeManifest;
const { backdrops: afterBackdrops, themedClipOrigins: afterOrigins } = afterManifest;
const hasTheme = (backdrops) =>
  Object.values(backdrops ?? {}).some(({ backgroundImage }) => backgroundImage !== 'none');
if (!beforeBackdrops || !afterBackdrops) {
  if (hasTheme(beforeBackdrops ?? afterBackdrops)) {
    throw new Error('Older capture manifests can only be compared with flat backdrops. Recapture both revisions.');
  }
  console.warn('Older capture manifest. Check that the backdrops match or recapture both revisions for review.');
} else if (!isDeepStrictEqual(beforeBackdrops, afterBackdrops)) {
  throw new Error('Before and after backdrops differ. Recapture both revisions under the same theme or flat backdrop.');
} else if (hasTheme(beforeBackdrops) && (!beforeOrigins || !isDeepStrictEqual(beforeOrigins, afterOrigins))) {
  throw new Error(
    'Compare the same themed crop origins. Recapture both revisions with the specimens in the same positions.',
  );
}

const referenceLabels = JSON.parse(await readFile(path.join(references, 'labels.json'), 'utf8'));
const escapeXml = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
await mkdir(output, { recursive: true });
for (const backdrop of ['dark', 'light']) {
  for (const kind of ['button', 'card', 'tinted-card', 'modal', 'pause']) {
    const name = `${backdrop}-${kind}`;
    const referenceName = `${backdrop}-${kind === 'tinted-card' ? 'card' : kind}`;
    const referenceLabel = referenceLabels[referenceName];
    if (
      typeof referenceLabel !== 'string' ||
      !/\b(exact|proxy)\b/i.test(referenceLabel) ||
      !referenceLabel.replace(/\b(exact|proxy)\b/gi, '').replace(/[^a-z\d]/gi, '') ||
      referenceLabel.length > 48
    ) {
      throw new Error(
        `${referenceName}: labels.json must identify the source and say exact or proxy (48 characters max)`,
      );
    }
    const pairs = await Promise.all(
      [
        [references, referenceName],
        [before, name],
        [after, name],
      ].map(async ([directory, imageName]) => {
        const files = [path.join(directory, `${imageName}.png`), path.join(directory, `${imageName}-2x.png`)];
        const images = await Promise.all(files.map(async (file) => ({ file, ...(await sharp(file).metadata()) })));
        if (images[1].width !== images[0].width * 2 || images[1].height !== images[0].height * 2) {
          throw new Error(`${imageName}: 2x image must be exactly twice the 1x dimensions in ${directory}`);
        }
        return images;
      }),
    );
    for (const scale of [1, 2]) {
      const suffix = scale === 2 ? '-2x' : '';
      const images = pairs.map((pair) => pair[scale - 1]);
      if (images[1].width !== images[2].width || images[1].height !== images[2].height) {
        throw new Error(`${name}: before and after dimensions differ; compare the layout change separately`);
      }
      const columnWidth = Math.max(280 * scale, ...images.map(({ width }) => width + 24 * scale));
      const height = Math.max(...images.map(({ height: imageHeight }) => imageHeight)) + 48 * scale;
      const labels = [referenceLabel, 'Before', 'After'];
      const heading = Buffer.from(
        `<svg width="${columnWidth * 3}" height="${32 * scale}" xmlns="http://www.w3.org/2000/svg">` +
          labels
            .map((label, index) => {
              const fit =
                label.length * 12 * scale > columnWidth - 24 * scale
                  ? ` textLength="${columnWidth - 24 * scale}" lengthAdjust="spacingAndGlyphs"`
                  : '';
              return `<text x="${index * columnWidth + 12 * scale}" y="${22 * scale}" fill="white" font-family="sans-serif" font-size="${12 * scale}"${fit}>${escapeXml(label)}</text>`;
            })
            .join('') +
          '</svg>',
      );
      const file = path.join(output, `${name}${suffix}.png`);
      await sharp({ create: { width: columnWidth * 3, height, channels: 3, background: '#181820' } })
        .composite([
          { input: heading, left: 0, top: 0 },
          ...images.map(({ file: input }, index) => ({
            input,
            left: index * columnWidth + 12 * scale,
            top: 32 * scale,
          })),
        ])
        .png()
        .toFile(file);
      console.log(file);
    }
  }
}
