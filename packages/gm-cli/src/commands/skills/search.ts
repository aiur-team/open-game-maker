import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { layeredCatalog, searchCatalog, searchRoles } from '../../skills/catalog.js';
import { readConcepts, readMechanics, searchConcepts, searchMechanics } from '../../skills/design.js';
import { inOrder, KINDS, type Kind, type Scored } from '../../skills/match.js';
import { locateSkillPack } from '../../skills/pack.js';
import { searchPages } from '../../skills/pages.js';

/* Beside roles and skills, a search of everything shows a few concepts, mechanics and skill pages. */
const SHOWN = 5;

export const command: GmCommand = {
  name: 'skills search',
  summary:
    'find roles, skills, their pages, design concepts and game mechanics by their words, or by the words a creator uses',
  usage: '<words…> [--kind role|skill|concept|mechanic|page]',
  example: 'skills search risk and reward',
  flags: { kind: { type: 'string', help: 'only role, skill, concept, mechanic or page' } },
  async run(ctx, args, flags) {
    const only = flags.kind as Kind | undefined;
    if (args.length === 0) throw new UsageError('gm skills search needs at least one word', 'gm help skills search');
    if (only !== undefined && !KINDS.includes(only))
      throw new UsageError(`--kind ${only} is not role, skill, concept, mechanic or page`, 'gm help skills search');
    const pack = locateSkillPack(ctx.cwd, ctx.skillsDir);
    const catalog = layeredCatalog(ctx);
    const concepts = readConcepts(pack);
    const found: Record<Kind, Scored[]> = {
      role: searchRoles(ctx, args),
      skill: searchCatalog(catalog, args),
      concept: searchConcepts(concepts, catalog, args),
      mechanic: searchMechanics(readMechanics(pack), concepts, args),
      page: searchPages(catalog, args),
    };
    const groups = only
      ? [{ what: '', flag: '', hits: found[only], limit: ctx.limit }]
      : [
          { what: ' roles and skills', flag: '', hits: [...found.role, ...found.skill], limit: ctx.limit },
          { what: ' concepts', flag: '--kind concept ', hits: found.concept, limit: Math.min(ctx.limit, SHOWN) },
          {
            what: ' mechanics',
            flag: '--kind mechanic ',
            hits: found.mechanic,
            limit: Math.min(ctx.limit, SHOWN),
          },
          { what: ' pages', flag: '--kind page ', hits: found.page, limit: Math.min(ctx.limit, SHOWN) },
        ];
    const shown = inOrder(groups.flatMap(({ hits, limit }) => inOrder(hits).slice(0, limit)));
    if (shown.length === 0) {
      ctx.err(`nothing matches ${args.join(' ')}`);
      return EXIT.failed;
    }
    for (const hit of shown)
      ctx.out(
        ctx.json
          ? JSON.stringify({ ...hit, words: undefined, score: undefined })
          : `${'page' in hit ? `${hit.name} ${hit.page}` : hit.name}  ${hit.kind}  ${hit.description}`,
      );
    if (ctx.json) return EXIT.ok;
    for (const { what, flag, hits, limit } of groups)
      if (hits.length > limit) ctx.out(`+${hits.length - limit} more${what}  (${flag}--limit ${hits.length})`);
    return EXIT.ok;
  },
};
