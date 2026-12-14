import { realpathSync, writeFileSync } from 'node:fs';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { createCompositeProvenance } from '../../image-provenance.js';
import { workspaceRoot } from '../../outbox.js';

export const command: GmCommand = {
  name: 'images record',
  summary: 'record source provenance for a composite image',
  usage: '<composite> --from <image-record.json>',
  example: 'images record review/title.png --from review/title-source.json',
  flags: {
    from: { type: 'string', help: 'image generation record that produced the source art' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1 || typeof flags.from !== 'string' || !flags.from)
      throw new UsageError('provide one composite and --from <image-record.json>', 'gm help images record');
    try {
      const root = realpathSync(workspaceRoot(ctx.cwd));
      const { image, provenance } = createCompositeProvenance(root, ctx.cwd, args[0]!, flags.from);
      writeFileSync(`${image.absolute}.provenance.json`, `${JSON.stringify(provenance, null, 2)}\n`);
      if (ctx.json) ctx.out(JSON.stringify({ image: image.relative, ...provenance }));
      else ctx.out(`recorded image provenance: ${image.relative}`);
      return EXIT.ok;
    } catch (error) {
      ctx.err(error instanceof Error ? error.message : String(error));
      return EXIT.failed;
    }
  },
};
