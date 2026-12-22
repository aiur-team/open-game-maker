// Usage: node sheet.mjs <out.png> <tile height> <columns> <file>...   Puts pictures side by side with their names.
import { createRequire } from 'node:module';
import { basename } from 'node:path';
const sharp = createRequire('/home/user/wt/3791b/apps/web/package.json')('sharp');
const [out, height, columns, ...files] = process.argv.slice(2);
const h = Number(height), cols = Number(columns), gap = 14, label = 24;
const tiles = await Promise.all(files.map(async (entry) => {
  const at = entry.indexOf('=');
  const [title, file] = at < 0 ? [undefined, entry] : [entry.slice(0, at), entry.slice(at + 1)];
  const image = await sharp(file).resize({ height: h }).png().toBuffer({ resolveWithObject: true });
  return { image: image.data, width: image.info.width, name: title ?? basename(file, '.png') };
}));
const rows = [];
for (let i = 0; i < tiles.length; i += cols) rows.push(tiles.slice(i, i + cols));
const width = Math.max(...rows.map((row) => row.reduce((sum, { width }) => sum + width + gap, gap)));
const parts = [];
rows.forEach((row, index) => {
  let left = gap;
  const top = gap + index * (h + label + gap);
  for (const { image, width, name } of row) {
    parts.push({ input: image, left, top: top + label });
    parts.push({ input: Buffer.from(`<svg width="${Math.max(width, 260)}" height="${label}"><text x="0" y="17" font-family="sans-serif" font-size="15" fill="#fff">${name}</text></svg>`), left, top });
    left += width + gap;
  }
});
await sharp({ create: { width: width + (process.env.TIGHT ? 0 : 200), height: gap + rows.length * (h + label + gap), channels: 3, background: '#555' } }).composite(parts).png().toFile(out);
