import { labelTickets, readCapabilities, readLabelAliases } from '@ogm/game-repo-template';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { rolesFor } from '../../skills/catalog.js';
import { locateSkillPack } from '../../skills/pack.js';
import { workRead } from '../../work-io.js';

export const command: GmCommand = {
  name: 'skills label',
  summary: 'give a ticket, or every open one, the area and roles it is missing',
  usage: '(--ticket <number> [--removed <label>] | --sweep) [--apply]',
  example: 'skills label --sweep',
  flags: {
    ticket: { type: 'number', help: 'the ticket to label' },
    removed: { type: 'string', help: 'a label just taken off it, which does not come back' },
    sweep: { type: 'boolean', default: false, help: 'all open tickets' },
    apply: { type: 'boolean', default: false, help: 'write the labels; without it they are only shown' },
  },
  async run(ctx, args, flags) {
    const ticket = flags.ticket as number | undefined;
    const valid = ticket === undefined || (Number.isSafeInteger(ticket) && ticket > 0);
    if (args.length > 0 || !valid || (ticket === undefined) !== (flags.sweep === true))
      throw new UsageError('gm skills label takes --ticket <number> or --sweep', 'gm help skills label');
    const pack = locateSkillPack(ctx.cwd, ctx.skillsDir);
    await labelTickets({
      gh: (command) => workRead(ctx, 'gh', command),
      roles: rolesFor(ctx.cwd, ctx.skillsDir),
      kinds: readCapabilities(pack),
      old: readLabelAliases(pack),
      ticket,
      removed: flags.removed as string | undefined,
      apply: flags.apply === true,
      out: ctx.out,
    });
    return EXIT.ok;
  },
};
