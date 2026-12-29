import { userRequest } from '../../account/client.js';
import { plain } from '../../account/sign-in.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { gameId, refusedBy } from '../../publish-upload.js';
import { versionsOf } from '../versions/index.js';

export const command: GmCommand = {
  name: 'rollback',
  summary: 'give players an earlier version of a game you may publish',
  usage: '<slug> <version>',
  example: 'rollback star-garden 1.4.0',
  flags: {},
  async run(ctx, args) {
    const [slug, version] = args;
    if (!slug || !version || args.length > 2)
      throw new UsageError('gm rollback takes a game and one of its versions', `gm versions ${slug ?? '<slug>'}`);
    const id = await gameId(ctx, slug);
    const release = (await versionsOf(ctx, id)).reverse().find((one) => one.version === version);
    if (!release) throw new UsageError(`${slug} has no version "${version}"`, `gm versions ${slug}`);
    const answer = await userRequest(ctx, `/games/${encodeURIComponent(id)}/rollback`, {
      body: { releaseId: release.id },
    });
    if (answer.status >= 400) throw refusedBy(answer);
    ctx.out(ctx.json ? JSON.stringify(answer.body) : plain(`players get ${version} again`));
    return EXIT.ok;
  },
};
