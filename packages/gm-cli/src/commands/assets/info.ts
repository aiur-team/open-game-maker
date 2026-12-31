import { cardById, loadIndex, type ResolvedCard } from '@ogm/asset-cards';

import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { printJson } from '../../context.js';

function size(card: ResolvedCard): string {
  const bounds = card.geometry?.bounds_m;
  if (bounds) return `${bounds.max.map((max, i) => (max - bounds.min[i]).toFixed(2)).join('x')}m`;
  const duration = (card.audio as { duration_s?: number } | undefined)?.duration_s;
  return duration === undefined ? '-' : `${duration}s`;
}

function metadataSummary(card: ResolvedCard): string {
  const blocks = (['sprite', 'rig', 'kit', 'geometry'] as const).filter((block) => card[block] !== undefined);
  const grid = card.sprite?.grid ?? card.map?.layout?.grid;
  const squares = grid?.cols && grid.rows && grid.cell_px ? `  grid=${grid.cols}x${grid.rows}@${grid.cell_px}px` : '';
  return `meta=${blocks.join(',') || '-'}${squares}`;
}

/** `id  kind/subkind  size  tris  rig  meta  license  uses`, blank (-) where a kind has no such field. */
function row(card: ResolvedCard): string {
  const kind = card.card_type === 'asset' ? `${card.kind}/${card.subkind ?? '-'}` : 'collection';
  const tris = card.geometry?.triangles === undefined ? '-' : `${card.geometry.triangles}tris`;
  return [
    card.id,
    kind,
    size(card),
    tris,
    card.rig?.rig_id ?? '-',
    metadataSummary(card),
    card.resolved.license,
    card.resolved.rights.uses.join(',') || '-',
  ].join('  ');
}

async function fromLibrary(ctx: GmContext, root: string, ids: string[], missing: string[]): Promise<void> {
  const index = await loadIndex(root);
  for (const id of ids) {
    const card = cardById(root, index, id);
    if (!card) missing.push(id);
    else if (ctx.json) printJson(ctx, card);
    else ctx.out(row(card));
  }
}

/** Without a library here the app answers, and also says whether the original may come to this machine. */
async function fromApp(ctx: GmContext, ids: string[], missing: string[]): Promise<void> {
  const { appInfo } = await import('../../library-app/info.js');
  for (const id of ids) {
    const found = await appInfo(ctx, id);
    if (!found) missing.push(id);
    else if (ctx.json) printJson(ctx, found.json);
    else ctx.out(`${row(found.card)}  ${found.original ? 'original' : found.original === false ? 'stand-in' : '-'}`);
  }
}

export const command: GmCommand = {
  name: 'assets info',
  summary: 'one line of facts per card id; --json for the full resolved card',
  usage: '<id...>',
  example: 'assets info t1:kenney-mini-dungeon/character-orc@2.0',
  flags: {},
  async run(ctx, args) {
    if (args.length === 0) throw new UsageError('no card id given', 'gm assets info <id>');
    const missing: string[] = [];
    if (ctx.assetsRoot === null) await fromApp(ctx, args, missing);
    else await fromLibrary(ctx, ctx.assetsRoot, args, missing);
    ctx.emit('assets.info', { args, missing: missing.length });
    if (missing.length > 0)
      throw new UsageError(`unknown card id ${missing.join(', ')}`, 'gm assets search <words> to find ids');
    return EXIT.ok;
  },
};
