import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

import { AgentTokenSchema } from '@ogm/contracts/agents';

import { EXIT, UsageError, type GmContext } from '../command.js';
import { SignInEnded } from './client.js';
import { saySignedIn, whoIs, working } from './sign-in.js';
import { appOrigin, forgetPending, readCredential, saveCredential, type Credential } from './store.js';

// An access key is a credential that the person made in the app (#4768). It comes in on standard input or by a hidden
// question, never as an argument, which other users of the computer and the shell's history could read.

type Terminal = { input: NodeJS.ReadableStream & { isTTY?: boolean }; output: { write(text: string): unknown } };

/** The first line of the input. A terminal is asked, and shows nothing of the answer. */
export async function readKey({ input, output }: Terminal = { input: process.stdin, output: process.stderr }) {
  const terminal = input.isTTY === true;
  if (terminal) output.write('paste the access key, which is not shown: ');
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const lines = createInterface({ input, output: silent, terminal, historySize: 0 });
  try {
    return await new Promise<string>((resolve) => {
      lines.once('line', resolve);
      lines.once('close', () => resolve(''));
    });
  } finally {
    lines.close();
    if (terminal) output.write('\n');
  }
}

export async function loginWithKey(
  ctx: GmContext,
  flags: Record<string, unknown>,
  read: () => Promise<string> = readKey,
): Promise<number> {
  if (flags.wait === true || flags['for-cloud'] === true)
    throw new UsageError('--key signs in at once, without --wait or --for-cloud', 'gm login --key');
  if (ctx.env?.OGM_AGENT_TOKEN)
    throw new UsageError(
      'OGM_AGENT_TOKEN is set here, and wins over a stored key',
      'put the key in that secret instead, or unset it',
    );
  const current = readCredential(ctx);
  const asked = typeof flags.app === 'string' ? appOrigin(flags.app) : undefined;
  if (current && asked && asked !== current.app)
    throw new UsageError(`this computer is signed in at ${current.app}`, 'gm logout, then gm login --key again');
  const app = asked ?? current?.app ?? (ctx.env?.OGM_APP_ORIGIN && appOrigin(ctx.env.OGM_APP_ORIGIN));
  if (!app)
    throw new UsageError(
      'which app made the key? gm needs its address',
      'gm login --key --app <the address of the app>',
    );

  const token = AgentTokenSchema.safeParse((await read()).trim()).data;
  if (!token)
    throw new UsageError(
      'that is not a whole access key',
      'copy it again, or make a new one in the app, in Settings > Agents',
    );
  if (current && current.token !== token) {
    const self = await working(ctx, current);
    /* Other agents here use it, and it may be another person's: only they decide to replace it. */
    if (self)
      throw new UsageError(
        `this computer is already signed in at ${app}, so the key was not stored`,
        'gm whoami to see as whom, and go on with that; or gm logout, then gm login --key again',
      );
  }
  const credential: Credential = { app, token, from: 'computer' };
  const self = await whoIs(credential).catch((error: unknown) => {
    if (!(error instanceof SignInEnded)) throw error;
    throw new UsageError(
      `${app} does not know this key, or it ended`,
      'make a new one in the app, in Settings > Agents',
    );
  });
  saveCredential(ctx, app, token);
  forgetPending(ctx, false);
  saySignedIn(ctx, credential, self);
  return EXIT.ok;
}
