import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  changePicturePath,
  changePublishPath,
  ChangeStatusSchema,
  gameChangesPath,
  type ChangeRefusal,
  type ChangeStatus,
} from '@ogm/contracts';

import { errorOf, requireCredential, userRequest, type Answer } from './account/client.js';
import { plain } from './account/sign-in.js';
import { CommandError, EXIT, UsageError, type GmContext } from './command.js';

/** The id of a game that the signed-in user may open, by its slug. */
export async function gameId(ctx: GmContext, slug: string): Promise<string> {
  const answer = await userRequest(ctx, `/games/resolve/${encodeURIComponent(slug)}`);
  const id = (answer.body as { game?: { id?: unknown } } | undefined)?.game?.id;
  if (answer.status !== 200 || typeof id !== 'string') throw new UsageError(`no game "${slug}" for you`, 'gm whoami');
  return id;
}

/** What the app says against a request, in its own words where it has any. */
export function refusedBy(answer: Answer): CommandError {
  const { message, details } = (answer.body ?? {}) as { message?: unknown; details?: { reasons?: unknown } };
  const reasons = Array.isArray(details?.reasons) ? (details.reasons as { detail?: unknown }[]) : [];
  const why = [errorOf(answer) ?? `HTTP ${answer.status}`, message, ...reasons.map(({ detail }) => detail)].filter(
    (one) => typeof one === 'string',
  );
  return new CommandError(plain(`the app refused: ${why.join(': ')}`));
}

function statusOf(answer: Answer): ChangeStatus {
  if (answer.status >= 400) throw refusedBy(answer);
  const parsed = ChangeStatusSchema.safeParse(answer.body);
  if (!parsed.success) throw new CommandError('the app answered something this gm does not know; update gm');
  return parsed.data;
}

/** Shows which check refused the build and keeps its pictures beside the game. */
async function showRefusal(ctx: GmContext, id: string, change: number, refusal: ChangeRefusal): Promise<void> {
  ctx.err(`refused by the check "${plain(refusal.check)}"`);
  for (const line of refusal.detail?.split('\n') ?? []) ctx.err(`  ${plain(line)}`);
  const { app, token } = requireCredential(ctx);
  const folder = join(ctx.cwd, '.gm', `change-${change}`);
  for (const name of refusal.pictures ?? []) {
    if (!/^[A-Za-z0-9][\w-]*\.png$/u.test(name)) continue;
    const headers = { authorization: `Bearer ${token}` };
    const url = `${app}/api/v1${changePicturePath(id, change, name)}`;
    const picture = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30_000) }).catch(
      () => undefined,
    );
    if (!picture?.ok) continue;
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, name), new Uint8Array(await picture.arrayBuffer()));
    ctx.err(`  picture: ${join('.gm', `change-${change}`, name)}`);
  }
}

/**
 * `gm publish <slug> --change <n>`: takes a change that was handed in one step further, and says where it is (#4698).
 * The studio builds and checks; 75 means that it is at work, and the same command then goes on from there.
 */
export async function publishHandedIn(ctx: GmContext, slug: string, value: string, look: boolean): Promise<number> {
  if (!/^[1-9]\d{0,9}$/u.test(value)) throw new UsageError('--change takes the number of a change', 'gm help publish');
  const change = Number(value);
  const id = await gameId(ctx, slug);
  const path = gameChangesPath(id, change);
  let status = statusOf(await userRequest(ctx, path));
  const say = (line: string) => (ctx.json ? undefined : ctx.out(line));
  const done = (code: number) => {
    if (ctx.json) ctx.out(JSON.stringify(status));
    return code;
  };
  const { build } = status;
  if (build?.preview) say(`preview: ${requireCredential(ctx).app}${build.preview}`);
  if (!build) throw new CommandError(`the studio has no build of change ${change}; hand it in again`);
  if (!status.publish) {
    if (build.refusal) {
      await showRefusal(ctx, id, change, build.refusal);
      return done(EXIT.failed);
    }
    if (build.state !== 'ready') {
      say(`the preview is ${build.state}`);
      return done(EXIT.host);
    }
    const open = status.checks.filter(({ state }) => state !== 'passed');
    for (const { name, state } of status.state === 'open' ? open : []) say(`${plain(name)}: ${state}`);
    if (look) return done(EXIT.ok);
    const body = { commit: status.commit };
    status = statusOf(await userRequest(ctx, changePublishPath(id, change), { body }));
  }
  const { publish } = status;
  if (!publish) throw new CommandError('the app did not take the publish');
  if (publish.refusal) {
    await showRefusal(ctx, id, change, publish.refusal);
    if (look || publish.buildId) return done(EXIT.failed);
    const body = { commit: status.commit };
    status = statusOf(await userRequest(ctx, changePublishPath(id, change), { body }));
    say('the studio builds it once more');
    return done(EXIT.host);
  }
  if (publish.state === 'published') {
    say(`published as ${plain(publish.version ?? '')}`);
    return done(EXIT.ok);
  }
  if (publish.state !== 'built' || !publish.buildId) {
    say(`the version for the players is ${publish.state}`);
    return done(EXIT.host);
  }
  if (look) {
    say('the version for the players is built and checked');
    return done(EXIT.ok);
  }
  const answer = await userRequest(ctx, `/games/${encodeURIComponent(id)}/publish`, {
    body: { buildId: publish.buildId },
  });
  if (answer.status >= 400) throw refusedBy(answer);
  status = statusOf(await userRequest(ctx, path));
  const live = status.publish?.state === 'published';
  say(live ? `published as ${plain(status.publish?.version ?? '')}` : 'the studio is checking the release');
  return done(live ? EXIT.ok : EXIT.host);
}
