import { GamePlan, HeldGamePlan, MAX_PLAN_STEPS } from '@ogm/contracts';

import { userRequest } from '../../account/client.js';
import { accepted, readInput } from '../../account/hand-in.js';
import { gameId } from '../../account/tickets.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';

const HELP = 'gm help plan submit';

export const command: GmCommand = {
  name: 'plan submit',
  summary: `hand in a plan for a game that exists (1 to ${MAX_PLAN_STEPS} steps), as its signed-in owner`,
  usage: '<game> <plan.json>',
  example: 'plan submit star-garden plan.json',
  flags: {},
  async run(ctx, args) {
    const [name, file] = args;
    if (!name || !file || args.length > 2) throw new UsageError('give a game and one plan file', HELP);
    const plan = readInput(ctx, file, GamePlan, 'the plan', HELP);
    const id = await gameId(ctx, name);
    const answer = await userRequest(ctx, `/games/${encodeURIComponent(id)}/plan`, { body: plan });
    const held = HeldGamePlan.parse(accepted('the plan', answer));
    if (ctx.json) {
      ctx.out(JSON.stringify(held));
      return EXIT.ok;
    }
    ctx.out(
      held.created
        ? 'The plan is handed in. Nobody starts its steps.'
        : 'This plan was handed in before; nothing changed.',
    );
    for (const { key, issue } of held.steps)
      ctx.out(`${key}  ${issue === undefined ? 'its ticket follows' : `#${issue}`}`);
    return EXIT.ok;
  },
};
