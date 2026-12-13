import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';

import { ZipReader } from '../../assets-export/zip-read.js';
import { UsageError, type GmCommand } from '../../command.js';
import { firmwareFlag, readFirmware, reportLayout } from '../../handheld/cli.js';
import { listLayoutFiles } from '../../handheld/layout.js';
import { validateLayout } from '../../handheld/validate.js';

const USAGE = 'gm export handheld validate --fw <firmware> <root|zip>';

export const command: GmCommand = {
  name: 'export handheld validate',
  summary: 'Check an SD-card export directory or ZIP against its firmware',
  usage: '--fw <firmware> <root|zip>',
  flags: { fw: firmwareFlag },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('Provide exactly one SD directory or ZIP', USAGE);
    const fw = readFirmware(flags.fw, USAGE);
    const path = resolve(ctx.cwd, args[0]!);
    const problems = await validateLayout(path, fw);
    if (problems.length) return reportLayout(ctx, [], problems);
    try {
      if ((await stat(path)).isDirectory()) return reportLayout(ctx, await listLayoutFiles(path), []);
      const zip = await ZipReader.open(path);
      try {
        return reportLayout(ctx, zip.entries.map(({ name }) => name).sort(), []);
      } finally {
        await zip.close();
      }
    } catch (error) {
      return reportLayout(ctx, [], [{ code: 'source', path: '.', detail: (error as Error).message }]);
    }
  },
};
