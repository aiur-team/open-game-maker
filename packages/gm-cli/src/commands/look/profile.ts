import { resolve } from 'node:path';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { profile, type Box, type Shape } from '../../look/profile.js';

export function parseBox(value: unknown): Box {
  if (typeof value !== 'string') throw new UsageError('a box is required', 'use x,y,w,h');
  const parts = value.split(',').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n)) || value.split(',').some((s) => !s.trim()))
    throw new UsageError('invalid box', 'use x,y,w,h');
  return { x: parts[0]!, y: parts[1]!, w: parts[2]!, h: parts[3]! };
}

export const command: GmCommand = {
  name: 'look profile',
  summary: 'compare a control’s rim and luminance with its reference',
  usage: '<reference> <render> --shape circle|capsule --ref-box x,y,w,h --cand-box x,y,w,h',
  flags: {
    shape: { type: 'string', help: 'control shape: circle or capsule' },
    'ref-box': { type: 'string', help: 'reference box x,y,w,h in pixels' },
    'cand-box': { type: 'string', help: 'render box x,y,w,h in pixels' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 2 || (flags.shape !== 'circle' && flags.shape !== 'capsule'))
      throw new UsageError('provide two images and a shape', 'gm help look profile');
    const result = await profile(
      resolve(ctx.cwd, args[0]!),
      resolve(ctx.cwd, args[1]!),
      flags.shape as Shape,
      parseBox(flags['ref-box']),
      parseBox(flags['cand-box']),
    );
    ctx.out(JSON.stringify(result));
    return result.ok ? EXIT.ok : EXIT.failed;
  },
};
