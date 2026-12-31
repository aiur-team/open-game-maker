import { readCapabilities, readRoles, routeAsk, suggestLabels } from '@ogm/game-repo-template';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { locateSkillPack } from '../../skills/pack.js';

export const command: GmCommand = {
  name: 'skills route',
  summary: 'name the area an ask belongs to and up to three roles that fit, with the words that matched',
  usage: '<ask text…>',
  example: 'skills route "Blobs: sound effects on menu taps"',
  flags: {},
  async run(ctx, args) {
    if (args.length === 0) throw new UsageError('gm skills route needs the ask text', 'gm help skills route');
    const pack = locateSkillPack(ctx.cwd, ctx.skillsDir);
    const matched = routeAsk(args.join(' '), readCapabilities(pack));
    if (matched.length === 0) {
      ctx.err('no kind of work matched: pick an area from gm-core/references/roles.md');
      return EXIT.failed;
    }
    const { area, labels, routes } = suggestLabels(matched, readRoles(pack));
    if (ctx.json) {
      ctx.out(JSON.stringify({ area, labels, routes }));
      return EXIT.ok;
    }
    ctx.out(labels.join(' '));
    for (const route of routes) ctx.out(`${route.kind}  ${route.labels.join(' ')}  (${route.hits.join(', ')})`);
    return EXIT.ok;
  },
};
