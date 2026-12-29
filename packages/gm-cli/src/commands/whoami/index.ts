import { requireCredential } from '../../account/client.js';
import { plain, whoIs } from '../../account/sign-in.js';
import { EXIT, type GmCommand } from '../../command.js';

export const command: GmCommand = {
  name: 'whoami',
  summary: 'whom gm is signed in as, their role, and their games with what they may do in each',
  flags: {},
  async run(ctx) {
    const credential = requireCredential(ctx);
    const self = await whoIs(credential);
    if (ctx.json) {
      ctx.out(JSON.stringify({ app: credential.app, ...self }));
      return EXIT.ok;
    }
    ctx.out(`${plain(self.displayName)}, ${self.role}, at ${credential.app}`);
    ctx.out(`signed in until ${self.expiresAt.slice(0, 10)}; each use renews it`);
    for (const { slug, title, abilities } of self.games.slice(0, ctx.limit))
      ctx.out(`${plain(slug)}  ${abilities.join(', ')}  ${plain(title)}`);
    if (self.games.length > ctx.limit)
      ctx.out(`+${self.games.length - ctx.limit} more  (--limit ${self.games.length})`);
    return EXIT.ok;
  },
};
