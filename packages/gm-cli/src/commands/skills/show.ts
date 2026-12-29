import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { readSkillAliases, skillAlias } from '@ogm/game-repo-template';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { layeredCatalog, mandatoryFor, rolesFor } from '../../skills/catalog.js';
import { locateSkillPack } from '../../skills/pack.js';

export const command: GmCommand = {
  name: 'skills show',
  summary: "print a skill's SKILL.md and the role labels that make it mandatory",
  usage: '<name>',
  example: 'skills show gm-audio',
  flags: {},
  async run(ctx, args) {
    if (args.length !== 1) throw new UsageError('gm skills show takes one skill name', 'gm help skills show');
    const asked = args[0]!;
    const catalog = layeredCatalog(ctx);
    const find = (name: string) => catalog.find((candidate) => candidate.name === name);
    /* A skill that exists wins: an installed pack can be older than the table. */
    const alias = find(asked)
      ? undefined
      : skillAlias(asked, readSkillAliases(locateSkillPack(ctx.cwd, ctx.skillsDir)));
    const name = alias?.skill ?? asked;
    const entry = find(name);
    if (!entry) throw new UsageError(`no skill named ${name}`, `gm skills search ${name}`);
    const file = alias?.page ? join(dirname(entry.file), alias.page) : entry.file;
    if (!existsSync(file)) throw new UsageError(`${name} has no page ${alias?.page} here`, 'gm skills sync');
    const roles = mandatoryFor(rolesFor(ctx.cwd, ctx.skillsDir), name);
    const text = readFileSync(file, 'utf8');
    if (ctx.json) {
      const moved = alias ? { alias: asked, ...(alias.page ? { page: alias.page } : {}) } : {};
      ctx.out(JSON.stringify({ name, ...moved, description: entry.description, mandatoryFor: roles, text }));
      return EXIT.ok;
    }
    if (alias) ctx.out(`${asked} is now ${name}${alias.page ? `, page ${alias.page}` : ''}`);
    if (roles.length > 0) ctx.out(`mandatory for: ${roles.join(', ')}`);
    ctx.out(text.trimEnd());
    return EXIT.ok;
  },
};
