import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { BakeoffError, markdownTable, readBakeoff, reviewCard, spend } from '../../bakeoff.js';
import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';

export const command: GmCommand = {
  name: 'bakeoff table',
  summary: 'build a bake-off’s side-by-side metrics table and review card from its arm.json files',
  usage: '<bake-off dir> [--card <card.json>]',
  example:
    'bakeoff table assets-local/review/pr-looks/goblin-boss-bakeoff --card assets-local/review/pr-looks/goblin-boss-bakeoff/card.json',
  flags: { card: { type: 'string', help: 'write the review card (one media item per arm, metrics row as its label)' } },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('provide the bake-off directory', 'gm help bakeoff table');
    let bakeoff;
    try {
      bakeoff = readBakeoff(resolve(ctx.cwd, args[0]!));
    } catch (error) {
      if (error instanceof BakeoffError) throw new CommandError(error.message);
      throw error;
    }
    const total = spend(bakeoff);
    if (total.real_usd > total.budget_usd)
      throw new CommandError(`real spend ${total.real_usd} USD passed the bake-off budget ${total.budget_usd} USD`);
    if (typeof flags.card === 'string')
      writeFileSync(resolve(ctx.cwd, flags.card), `${JSON.stringify(reviewCard(bakeoff), null, 1)}\n`);
    ctx.out(
      ctx.json
        ? JSON.stringify({ title: bakeoff.spec.title, arms: bakeoff.arms, spend: total })
        : markdownTable(bakeoff),
    );
    return EXIT.ok;
  },
};
