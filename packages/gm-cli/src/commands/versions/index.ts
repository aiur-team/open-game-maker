import { z } from 'zod';

import { userRequest } from '../../account/client.js';
import { plain } from '../../account/sign-in.js';
import { CommandError, EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { gameId, refusedBy } from '../../publish-upload.js';

const Release = z.looseObject({
  ...{ id: z.string(), version: z.string(), kind: z.string(), publishedAt: z.string() },
  changelog: z.looseObject({ summary: z.string() }),
});

/** Every version of a game that players ever got, oldest first. */
export async function versionsOf(ctx: GmContext, id: string) {
  const answer = await userRequest(ctx, `/games/${encodeURIComponent(id)}/releases`);
  if (answer.status !== 200) throw refusedBy(answer);
  const parsed = z.looseObject({ releases: z.array(Release) }).safeParse(answer.body);
  if (!parsed.success) throw new CommandError('the app answered something this gm does not know; update gm');
  return parsed.data.releases;
}

export const command: GmCommand = {
  name: 'versions',
  summary: 'the published versions of a game you may publish, newest first',
  usage: '<slug>',
  example: 'versions star-garden',
  flags: {},
  async run(ctx, args) {
    if (args.length !== 1) throw new UsageError('gm versions takes one game', 'gm help versions');
    const releases = (await versionsOf(ctx, await gameId(ctx, args[0]!))).reverse();
    if (ctx.json) {
      ctx.out(JSON.stringify({ releases }));
      return EXIT.ok;
    }
    for (const { version, publishedAt, kind, changelog } of releases.slice(0, ctx.limit))
      ctx.out(plain(`${version}  ${publishedAt.slice(0, 10)}  ${kind}  ${changelog.summary}`));
    if (releases.length > ctx.limit) ctx.out(`+${releases.length - ctx.limit} more  (--limit ${releases.length})`);
    if (!releases.length) ctx.out('nothing published yet');
    return EXIT.ok;
  },
};
