import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson, requireAssetsRoot } from '../../context.js';
import { importLayout, normalizeLayout } from '../../maps/import-layout.js';

export const command: GmCommand = {
  name: 'maps import',
  summary: 'validate and link an extracted inspiration layout to its source map',
  usage: '<layout.json> [--json]',
  example: 'maps import extracted-crypt.json',
  flags: {},
  async run(ctx, args) {
    if (args.length !== 1) throw new UsageError('give one extracted layout JSON file', 'gm maps import <layout.json>');
    const root = requireAssetsRoot(ctx);
    let doc: unknown;
    try {
      doc = JSON.parse(await readFile(resolve(ctx.cwd, args[0]!), 'utf8')) as unknown;
    } catch {
      throw new CommandError('cannot read extracted layout JSON');
    }
    const spec = normalizeLayout(doc);
    const path = await importLayout(root, spec);
    if (ctx.json) printJson(ctx, { id: spec.id, card: spec.source.card_id, path });
    else ctx.out(`Imported ${spec.id}. Run gm maps index to refresh search.`);
    return EXIT.ok;
  },
};
