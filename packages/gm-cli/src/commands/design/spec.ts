import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { edges, palette, regions } from '../../design/measure.js';
import { scaffold } from '../../design/scaffold.js';
import { refineParts } from '../../design/refine.js';
import { cutStandIns } from '../../design/stand-ins.js';
import { parseVision } from '../../design/vision.js';
import { workspaceRoot } from '../../outbox.js';
import { catalogRoot } from '../../skills/catalog.js';

const exec = promisify(execFile);

export const command: GmCommand = {
  name: 'design spec',
  summary: 'measure an existing screen image for an editable artboard',
  usage: '<image> [--out <dir>]',
  flags: { out: { type: 'string', default: 'design-spec', help: 'new output directory (default: design-spec)' } },
  async run(ctx, args, flags) {
    if (args.length !== 1 || (flags.out !== undefined && typeof flags.out !== 'string'))
      throw new UsageError('provide an image and optional --out directory', 'gm design spec <image> [--out <dir>]');
    const root = workspaceRoot(ctx.cwd),
      source = resolve(ctx.cwd, args[0]!),
      out = resolve(ctx.cwd, typeof flags.out === 'string' ? flags.out : 'design-spec');
    const exists = await lstat(out).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      },
    );
    if (exists) throw new UsageError('output directory already exists', 'choose a new --out directory');
    const { data, info } = await sharp(source)
      .rotate()
      .removeAlpha()
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true });
    const colors = palette(data),
      boxes = regions(data, info.width, info.height),
      lines = edges(data, info.width, info.height);
    const scratch = join(root, '.gm-mock', 'design-spec', randomUUID());
    await mkdir(scratch, { recursive: true });
    const question = join(scratch, 'prompt.txt');
    await writeFile(
      question,
      `Measure the screen image at ${info.width}x${info.height} pixels. Return the answer as one \`\`\`json fenced block holding a JSON object with parts, paletteRoles and background (a hex colour). parts is an array of visible panels, boards, buttons, text and illustrated assets, including icons and characters; each entry has unique kebab-case name, kind (panel, board, button, text, image), integer x, y, width, height in source pixels, hex color, optional borderRadius, borderWidth and hex borderColor, and for text its text, fontSize in pixels and fontWeight (100-900). Each image part needs assetDescription describing the visible icon or character for a pack search. Use these measured candidate colour regions as hints, not as complete parts: ${JSON.stringify(boxes)}. Edge coordinates (x and y): ${JSON.stringify(lines)}. Give one short semantic role in paletteRoles for each of these colours, in order: ${JSON.stringify(colors)}. Do not invent text.`,
      'utf8',
    );
    const script = join(catalogRoot(root, ctx.skillsDir), 'gm-image-mock', 'scripts', 'request-mock.py');
    const result = await exec(
      'python3',
      [script, '--kind', 'look', '--no-look-log', '--ref', source, '--prompt-file', question, '--out', scratch],
      { cwd: root, timeout: 620_000 },
    );
    const answer = await readFile(resolve(root, result.stdout.trim()), 'utf8');
    const measured = parseVision(answer, info.width, info.height, colors.length);
    const refined = refineParts(measured.parts, data, info.width, info.height);
    await mkdir(dirname(out), { recursive: true });
    await mkdir(out);
    const parts = await cutStandIns(source, refined, info.width, info.height, out);
    await writeFile(
      join(out, 'spec.json'),
      JSON.stringify(
        {
          source: args[0],
          width: info.width,
          height: info.height,
          background: measured.background,
          palette: colors.map((color, i) => ({ ...color, role: measured.paletteRoles[i] })),
          candidates: boxes,
          edges: lines,
          visionParts: measured.parts,
          parts,
        },
        null,
        2,
      ) + '\n',
      { flag: 'wx' },
    );
    await writeFile(join(out, 'index.html'), scaffold(info.width, info.height, parts, measured.background), {
      flag: 'wx',
    });
    ctx.out(
      `wrote ${out}; render index.html, compare it with the image (gm look score) and refine it before approving it`,
    );
    return EXIT.ok;
  },
};
