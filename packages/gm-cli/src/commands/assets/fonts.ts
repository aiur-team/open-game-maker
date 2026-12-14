import { readdir, stat } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';

import { fontFamilies, type FontFace } from '@ogm/asset-cards';
import { measureFont } from '@ogm/asset-measure';

import { EXIT, type GmCommand } from '../../command.js';
import { printJson, requireAssetsRoot } from '../../context.js';

const FONT_FILES = new Set(['.ttf', '.otf']);

async function fontFiles(path: string): Promise<string[]> {
  if (!(await stat(path)).isDirectory()) return [path];
  const entries = await readdir(path, { recursive: true });
  return entries
    .filter((entry) => FONT_FILES.has(extname(entry).toLowerCase()))
    .map((entry) => join(path, entry))
    .sort();
}

export const command: GmCommand = {
  name: 'assets fonts',
  summary: 'measure font files: style categories per family and which bold and italic faces it ships',
  usage: '[path...]',
  example: 'assets fonts packs/kenney-fonts',
  flags: {},
  async run(ctx, args) {
    const root = args.length === 0 ? requireAssetsRoot(ctx) : ctx.cwd;
    const paths = args.length === 0 ? [join(root, 'packs')] : args.map((arg) => resolve(ctx.cwd, arg));
    const byFace = new Map<string, FontFace>();
    let unreadable = 0;
    for (const file of (await Promise.all(paths.map(fontFiles))).flat()) {
      try {
        const font = await measureFont(file);
        // Packs often bundle the same face (a UI kit's copy of Kenney Future); keep the first, unless a later copy is
        // the variable build, whose weight axis is what offers Bold.
        const key = `${font.family}\u0000${font.style}`;
        const kept = byFace.get(key);
        if (kept && (kept.font.weight_range || !font.weight_range)) continue;
        byFace.set(key, { ref: relative(root, file), font });
      } catch {
        unreadable += 1;
        ctx.err(`unreadable font ${relative(root, file)}`);
      }
    }
    const faces = [...byFace.values()];
    for (const family of fontFamilies(faces)) {
      if (ctx.json) {
        printJson(ctx, family);
        continue;
      }
      const toggles = (['bold', 'italic', 'bold_italic'] as const).filter((style) => family[style]);
      ctx.out(
        [
          family.family,
          family.categories.join(',') || '-',
          family.faces.map((face) => face.style).join(','),
          toggles.join(',') || '-',
        ].join('  '),
      );
    }
    ctx.emit('assets.fonts', { faces: faces.length, unreadable });
    return EXIT.ok;
  },
};
