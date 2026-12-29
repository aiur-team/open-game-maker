import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { layeredCatalog, searchCatalog } from '../../skills/catalog.js';
import { searchPages } from '../../skills/pages.js';

export const command: GmCommand = {
  name: 'skills search',
  summary: 'find on-demand skills by words in their name or description, and their pages by title and headings',
  usage: '<words…>',
  example: 'skills search camera shake',
  flags: {},
  async run(ctx, args) {
    if (args.length === 0) throw new UsageError('gm skills search needs at least one word', 'gm help skills search');
    const catalog = layeredCatalog(ctx);
    const skills = searchCatalog(catalog, args).map(({ name, description }) => ({ name, description }));
    const hits = [...skills, ...searchPages(catalog, args)];
    if (hits.length === 0) {
      ctx.err(`no skill matches ${args.join(' ')}`);
      return EXIT.failed;
    }
    for (const hit of hits.slice(0, ctx.limit))
      ctx.out(
        ctx.json ? JSON.stringify(hit) : `${'page' in hit ? `${hit.name} ${hit.page}` : hit.name}  ${hit.description}`,
      );
    if (!ctx.json && hits.length > ctx.limit) ctx.out(`+${hits.length - ctx.limit} more  (--limit ${hits.length})`);
    return EXIT.ok;
  },
};
