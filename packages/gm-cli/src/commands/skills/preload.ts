import { realpathSync } from 'node:fs';
import { relative } from 'node:path';

import {
  PreloadError,
  preloadText,
  readLabelAliases,
  readSkillAliases,
  readTicket,
  skillsConfig,
} from '@ogm/game-repo-template';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { areasFor, layeredCatalog, rolesFor } from '../../skills/catalog.js';
import { locateSkillPack } from '../../skills/pack.js';
import { workRead } from '../../work-io.js';
import { instanceGames } from './config.js';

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
    if (ticket !== undefined) {
      const read = await readTicket((command) => workRead(ctx, 'gh', command), ticket);
      if (!read) throw new CommandError(`#${ticket} is a pull request, not a ticket`);
      labels = read.labels;
    }
    const catalog = layeredCatalog(ctx);
    const cwd = realpathSync(ctx.cwd);
    const pack = locateSkillPack(ctx.cwd, ctx.skillsDir);
    const aliases = readSkillAliases(pack);
    try {
      const text = preloadText({
        labels,
        ticket,
        config: skillsConfig(rolesFor(ctx.cwd, ctx.skillsDir), instanceGames(ctx.cwd), aliases),
        old: readLabelAliases(pack),
        areas: areasFor(ctx.cwd, ctx.skillsDir),
        find(skill) {
          const file = catalog.find(({ name }) => name === skill)?.file;
          if (!file) return undefined;
          const local = relative(cwd, file);
          return { file, shown: local.startsWith('..') ? file : local };
        },
        maxBytes: flags['max-bytes'] as number | undefined,
      });
      text.split('\n').forEach((line) => ctx.out(line));
    } catch (error) {
      if (error instanceof PreloadError) throw new CommandError(error.message);
      throw error;
    }
    return EXIT.ok;
  },
};
