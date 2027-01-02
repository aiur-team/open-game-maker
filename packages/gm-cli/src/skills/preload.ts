import { realpathSync } from 'node:fs';
import { relative } from 'node:path';

import { PreloadError, preloadText, readLabelAliases, readSkillAliases, skillsConfig } from '@ogm/game-repo-template';

import { CommandError, type GmContext } from '../command.js';
import { instanceGames } from '../commands/skills/config.js';
import { areasFor, layeredCatalog, rolesFor } from './catalog.js';
import { locateSkillPack } from './pack.js';
import { readResources, resourceLines } from './resources.js';

/** Prints what an agent starts with for these labels, as `gm skills preload` and `gm work start` both do. */
export function printPreload(
  ctx: GmContext,
  { labels, ticket, title = '', maxBytes }: { labels: string[]; ticket?: number; title?: string; maxBytes?: number },
): void {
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
      tools: resourceLines(readResources(pack), title, labels),
      find(skill) {
        const file = catalog.find(({ name }) => name === skill)?.file;
        if (!file) return undefined;
        const local = relative(cwd, file);
        return { file, shown: local.startsWith('..') ? file : local };
      },
      maxBytes,
    });
    text.split('\n').forEach((line) => ctx.out(line));
  } catch (error) {
    if (error instanceof PreloadError) throw new CommandError(error.message);
    throw error;
  }
}
