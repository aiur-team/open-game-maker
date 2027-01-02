import { readTicket } from '@ogm/game-repo-template';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printPreload } from '../../skills/preload.js';
import { workRead } from '../../work-io.js';

export const command: GmCommand = {
  name: 'skills preload',
  summary: "print the text an agent starts with: the skills of its ticket's labels, and the other roles it may take",
  usage: '(--ticket <number> | --labels <a,b>) [--max-bytes <n>]',
  example: 'skills preload --ticket 4682',
  flags: {
    ticket: { type: 'number', help: 'read the labels of this ticket' },
    labels: { type: 'string', help: 'the labels, with commas' },
    'max-bytes': { type: 'number', help: 'name the skills that do not fit instead of printing them' },
  },
  async run(ctx, args, flags) {
    const ticket = flags.ticket as number | undefined;
    const valid = ticket === undefined || (Number.isSafeInteger(ticket) && ticket > 0);
    if (args.length > 0 || !valid || (ticket === undefined) === (flags.labels === undefined))
      throw new UsageError('gm skills preload takes --ticket <number> or --labels <a,b>', 'gm help skills preload');
    let labels = String(flags.labels ?? '')
      .split(',')
      .map((label) => label.trim())
      .filter(Boolean);
    let title = '';
    if (ticket !== undefined) {
      const read = await readTicket((command) => workRead(ctx, 'gh', command), ticket);
      if (!read) throw new CommandError(`#${ticket} is a pull request, not a ticket`);
      ({ labels, title } = read);
    }
    printPreload(ctx, { labels, ticket, title, maxBytes: flags['max-bytes'] as number | undefined });
    return EXIT.ok;
  },
};
