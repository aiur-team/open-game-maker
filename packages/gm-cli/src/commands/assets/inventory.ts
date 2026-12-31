import { join } from 'node:path';

import { createLibraryInventory, LIBRARY_INVENTORY_FILE } from '@ogm/asset-cards';
import { derivativeSourceIds } from '@ogm/game-repo-template';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { requireAssetsRoot } from '../../context.js';
import { assetFolders } from '../../asset-game-paths.js';
import { readLock, writeGeneratedText } from '../../lock.js';

export const command: GmCommand = {
  name: 'assets inventory',
  summary: 'refresh this game’s asset-library inventory snapshot',
  usage: '',
  example: 'assets inventory',
  flags: {},
  async run(ctx, args) {
    if (args.length) throw new UsageError('assets inventory takes no arguments', 'gm assets inventory');
    const { metadata } = assetFolders(ctx.cwd);
    const lock = await readLock(metadata);
    if (!lock) throw new UsageError('assets.lock.json not found', 'gm assets use <id>');
    const root = requireAssetsRoot(ctx);
    let text: string;
    try {
      text = await createLibraryInventory(root, lock.assets.flatMap(derivativeSourceIds), {
        assetIds: lock.assets.map((entry) => entry.id),
        onPack: ({ pack, index, total }) => ctx.out(`[${index}/${total}] ${pack}`),
      });
    } catch (error) {
      throw new UsageError(
        `cannot create asset inventory: ${error instanceof Error ? error.message : 'library unavailable'}`,
        "check this game's packs in the host asset library",
      );
    }
    await writeGeneratedText(join(metadata, LIBRARY_INVENTORY_FILE), text);
    ctx.out(`Updated ${LIBRARY_INVENTORY_FILE}; commit it with your asset changes.`);
    ctx.emit('assets.inventory', { file: LIBRARY_INVENTORY_FILE });
    return EXIT.ok;
  },
};
