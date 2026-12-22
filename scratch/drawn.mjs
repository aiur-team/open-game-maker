/* For every picture of the walk: is the text of the box really drawn? Counts strong edges inside the text field. */
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
const sharp = createRequire('/home/user/wt/3791b/apps/web/package.json')('sharp');
const [log, folder] = process.argv.slice(2);
let looked = 0;
for (const line of readFileSync(log, 'utf8').split('\n')) {
  const match = /^([a-z0-9.x-]+-(?:one|several|long)) (\{.*\})$/.exec(line.trim());
  if (!match) continue;
  const file = `${folder}/${match[1]}.png`;
  if (!existsSync(file)) continue;
  const seen = JSON.parse(match[2]);
  const box = seen.input ?? seen.text ?? seen.textarea;
  if (!box) { console.log('no field in', match[1], Object.keys(seen).join()); continue; }
  const [left, top, right, bottom] = Array.isArray(box) ? box : [box.left ?? box.x, box.top ?? box.y, box.right ?? box.x + box.width, box.bottom ?? box.y + box.height];
  const { data, info } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true });
  const scale = 2; let edges = 0;
  for (let y = Math.max(0, Math.round(top * scale)); y < Math.min(info.height, Math.round(bottom * scale)); y += 1)
    for (let x = Math.max(1, Math.round(left * scale)); x < Math.min(info.width, Math.round(right * scale)); x += 1)
      if (Math.abs(data[y * info.width + x] - data[y * info.width + x - 1]) > 60) edges += 1;
  looked += 1;
  if (edges < 300) console.log('not drawn?', match[1], edges);
}
console.log('looked at', looked);
