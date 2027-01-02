import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { layeredCatalog, searchCatalog, searchRoles } from '../../skills/catalog.js';
import { readConcepts, readMechanics, searchConcepts, searchMechanics } from '../../skills/design.js';
import { inOrder, KINDS, type Kind, type Scored } from '../../skills/match.js';
import { locateSkillPack } from '../../skills/pack.js';
import { searchPages } from '../../skills/pages.js';
import { ENGINES, readResources, searchResources, STYLES } from '../../skills/resources.js';

/* Beside roles and skills, a search of everything shows a few of the others. */
const SHOWN = 5;
const TOOLS_SHOWN = 3;
const KIND_LIST = 'role, skill, resource, concept, mechanic or page';

export const command: GmCommand = {
  name: 'skills search',
  summary: 'find roles, skills, their pages, tools, design concepts and game mechanics by the words a creator uses',
  usage: '<words…> [--kind role|skill|resource|concept|mechanic|page] [--engine <name>] [--style <name>] [--rejected]',
  example: 'skills search risk and reward',
  flags: {
    kind: { type: 'string', help: `only ${KIND_LIST}` },
    engine: { type: 'string', help: `only resources for this engine: ${ENGINES.join(', ')}` },
    style: { type: 'string', help: `only resources for this art style: ${STYLES.join(', ')}` },
    rejected: { type: 'boolean', help: 'also resources we turned down, with the reason' },
  },
  async run(ctx, args, flags) {
    const fit = { engine: flags.engine as string | undefined, style: flags.style as string | undefined };
    const rejected = flags.rejected === true;
    const only = (flags.kind ?? (fit.engine || fit.style || rejected ? 'resource' : undefined)) as Kind | undefined;
    if (args.length === 0) throw new UsageError('gm skills search needs at least one word', 'gm help skills search');
    if (only !== undefined && !KINDS.includes(only))
      throw new UsageError(`--kind ${only} is not ${KIND_LIST}`, 'gm help skills search');
    for (const [flag, value, known] of [
      ['engine', fit.engine, ENGINES],
      ['style', fit.style, STYLES],
    ] as const)
      if (value !== undefined && !known.includes(value))
        throw new UsageError(`--${flag} ${value} is not one of ${known.join(', ')}`, 'gm help skills search');
    const pack = locateSkillPack(ctx.cwd, ctx.skillsDir);
    const catalog = layeredCatalog(ctx);
    const concepts = readConcepts(pack);
    const found: Record<Kind, Scored[]> = {
      role: searchRoles(ctx, args),
      skill: searchCatalog(catalog, args),
      resource: searchResources(readResources(pack), args, fit, rejected),
      concept: searchConcepts(concepts, catalog, args),
      mechanic: searchMechanics(readMechanics(pack), concepts, args),
      page: searchPages(catalog, args),
    };
    const groups = only
      ? [{ what: '', flag: '', hits: found[only], limit: ctx.limit }]
      : [
          { what: ' roles and skills', flag: '', hits: [...found.role, ...found.skill], limit: ctx.limit },
          {
            what: ' resources',
            flag: '--kind resource ',
            hits: found.resource,
            limit: Math.min(ctx.limit, TOOLS_SHOWN),
          },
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
