// Usage: node panels.mjs <out.png> <crop height, picture pixels> <across|down> <title=state>...
// For each state four pictures at the same size: the approved board, the app before, the app now, and the difference
// picture of `gm design compare` (the third part of its sheet).
import { createRequire } from 'node:module';
const sharp = createRequire('/home/user/wt/3791b/apps/web/package.json')('sharp');
const dir = '/home/user/wt/out/3791b/board';
const [out, crop, way, ...states] = process.argv.slice(2);
const now = process.env.NOW ?? 'after';
const gap = 24, label = 44, side = way === 'across' ? 190 : 0;
const heads = ['Approved board', 'Before', process.env.NOW_TITLE ?? 'Now', 'Difference (board and now)'];
const rows = [];
for (const entry of states) {
  const [title, state] = entry.split('=');
  const { width, height } = await sharp(`${dir}/board-${state}.png`).metadata();
  const cut = { left: 0, top: height - Number(crop), width, height: Number(crop) };
  const files = [`${dir}/board-${state}.png`, `${dir}/before-${state}.png`, `${dir}/${now}-${state}.png`];
  const panels = await Promise.all(files.map((file) => sharp(file).removeAlpha().extract(cut).png().toBuffer()));
  const sheet = await sharp(`${dir}/${now}-${state}/compare-sheet.png`).removeAlpha().extract({ left: 2 * (width + 20), top: 0, width, height }).png().toBuffer();
  panels.push(await sharp(sheet).extract(cut).png().toBuffer());
  rows.push({ title, width, panels });
}
const text = (words, size, width, height, fill = '#fff') =>
  Buffer.from(`<svg width="${width}" height="${height}"><text x="0" y="${Math.round(size * 1.15)}" font-family="sans-serif" font-size="${size}" fill="${fill}">${words}</text></svg>`);
const parts = [];
let width, height;
const h = Number(crop);
if (way === 'across') {
  const w = rows[0].width;
  width = side + 4 * (w + gap) + gap;
  height = gap + label + rows.length * (h + gap);
  heads.forEach((head, index) => parts.push({ input: text(head, 28, w, label), left: side + gap + index * (w + gap), top: gap }));
  rows.forEach((row, line) => {
    const top = gap + label + line * (h + gap);
    parts.push({ input: text(row.title, 26, side, 40), left: gap, top: top + Math.round(h / 2) - 20 });
    row.panels.forEach((panel, index) => parts.push({ input: panel, left: side + gap + index * (w + gap), top }));
  });
} else {
  width = Math.max(...rows.map((row) => row.width)) + 2 * gap;
  let top = gap;
  for (const row of rows) {
    row.panels.forEach((panel, index) => {
      parts.push({ input: text(`${row.title}: ${heads[index]}`, 26, row.width, label), left: gap, top });
      parts.push({ input: panel, left: gap, top: top + label });
      top += label + h + gap;
    });
    top += gap;
  }
  height = top;
}
await sharp({ create: { width, height, channels: 3, background: '#555' } }).composite(parts).png({ compressionLevel: 9 }).toFile(out);
console.log(out, width, height);
