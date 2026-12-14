import { readCapabilities, routeAsk, routeLabels } from '@ogm/game-repo-template';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { locateSkillPack } from '../../skills/pack.js';

export const command: GmCommand = {
  name: 'skills route',
  summary:
    'name the role labels an ask needs, from the capability table, so its skills load without anyone remembering',
  usage: '<ask text…>',
  example: 'skills route "Blobs: sound effects on menu taps"',
  flags: {},
  async run(ctx, args) {
    if (args.length === 0) throw new UsageError('gm skills route needs the ask text', 'gm help skills route');
    const routes = routeAsk(args.join(' '), readCapabilities(locateSkillPack(ctx.cwd, ctx.skillsDir)));
    if (routes.length === 0) {
      ctx.err('no kind of work matched: pick role labels from gm-core/references/roles.md');
      return EXIT.failed;
    }
    const labels = routeLabels(routes);
    if (ctx.json) {
      ctx.out(JSON.stringify({ labels, routes }));
      return EXIT.ok;
    }
    ctx.out(labels.join(' '));
    for (const route of routes) ctx.out(`${route.kind}  ${route.labels.join(' ')}  (${route.hits.join(', ')})`);
    return EXIT.ok;
  },
};
