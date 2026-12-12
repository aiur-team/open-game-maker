import { resolve } from 'node:path';

import type { SupportedGame } from '@ogm/contracts';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printSafeJson } from '../../context.js';
import { loadSupportedGamesCatalog } from '../../external-import/catalog.js';

function describeGame(game: SupportedGame, out: (line: string) => void): void {
  out(`${game.id}  ${game.title}`);
  out(game.description);
  for (const media of game.media) out(`  ${media.kind} ${media.alt} (${media.credit}) ${media.url}`);
  for (const release of game.releases) {
    const { upstream, recipe, shims, compatibility, verification } = release;
    out(`Release ${release.version}`);
    out(`  Upstream ${upstream.version} ${upstream.repository} @ ${upstream.revision}`);
    out(`  Recipe ${recipe.path} in ${recipe.repository} @ ${recipe.revision} (SHA-256 ${recipe.sha256})`);
    for (const patch of recipe.patches) out(`  Patch ${patch}`);
    for (const shim of shims) out(`  Shim ${shim.entry} ${shim.version} @ ${shim.coreRevision}`);
    for (const license of release.licenses) out(`  License ${license.name} (${license.scope})`);
    out(`  Devices ${compatibility.devices.join(', ')}`);
    out(`  Controls ${compatibility.controls.join(', ')}`);
    out(`  Editor ${compatibility.editor}`);
    out(`  Saves ${compatibility.saves}`);
    for (const limitation of compatibility.limitations) out(`  Limitation ${limitation}`);
    out(`  Verified ${verification.date} ${verification.evidence}`);
  }
}

export const command: GmCommand = {
  name: 'games supported',
  summary: 'list or inspect titles in a saved supported-games catalog',
  usage: '[<id>] --catalog <file>',
  flags: { catalog: { type: 'string', help: 'local supported-games catalog JSON export' } },
  async run(ctx, args, flags) {
    if (args.length > 1 || typeof flags.catalog !== 'string' || !flags.catalog)
      throw new UsageError('expected --catalog <file> and at most one supported-game ID', 'gm help games supported');

    const catalog = loadSupportedGamesCatalog(resolve(ctx.cwd, flags.catalog));
    const out = (line: string) => ctx.out(line.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' '));
    const [id] = args;
    if (id !== undefined) {
      const game = catalog.games.find((entry) => entry.id === id);
      if (!game) throw new UsageError('unknown supported-game ID', 'gm games supported --catalog <file>');
      if (ctx.json) printSafeJson(ctx, { game });
      else describeGame(game, out);
    } else if (ctx.json) {
      printSafeJson(ctx, catalog);
    } else if (catalog.games.length === 0) {
      out('No supported games in this catalog.');
    } else {
      for (const game of catalog.games.slice(0, ctx.limit)) out(`${game.id}  ${game.title}`);
      if (catalog.games.length > ctx.limit)
        out(`+${catalog.games.length - ctx.limit} more  (--limit ${catalog.games.length})`);
    }
    return EXIT.ok;
  },
};
