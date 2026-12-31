import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The scenes' files in order, as an ffmpeg concat list with exact lengths. */
export function writeConcat(dir: string, name: string, extension: string, scenes: { seconds: number }[]): string {
  const list = join(dir, `${name}.txt`);
  writeFileSync(
    list,
    scenes.map((scene, i) => `file '${i}.${extension}'\nduration ${scene.seconds.toFixed(6)}\n`).join(''),
  );
  return list;
}
