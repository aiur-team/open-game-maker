import { homedir } from 'node:os';
import { join } from 'node:path';
import { qaAppOrigin, UsageError, type GmContext } from './command.js';
import { readEnvFile } from './commands/publish/index.js';

/** Resolve an OGM games-host build to its signed-in, opaque app-shell route. */
type HostedRoomTarget = {
  url: string;
  requireAuthenticated?: true;
};
type HostedTarget = HostedRoomTarget & { cookie: { name: string; value: string; url: string } };
export class QaSessionRequiredError extends UsageError {
  constructor(player = false) {
    super(
      'a current QA session is required',
      player ? 'run ops/bin/ogm-qa-health-sessions --player' : 'run ops/bin/ogm-qa-session',
    );
  }
}

export function hostedBuild(ctx: GmContext, raw: string, session?: 'player'): HostedTarget | undefined;
export function hostedBuild(ctx: GmContext, raw: string, storageStates: true): HostedRoomTarget | undefined;
export function hostedBuild(
  ctx: GmContext,
  raw: string,
  session?: 'player' | true,
): HostedTarget | HostedRoomTarget | undefined {
  const storageStates = session === true;
  const directory = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
  const api = readEnvFile(join(directory, 'api.env'));
  const games = ctx.env?.OGM_GAMES_ORIGIN ?? api.OGM_GAMES_ORIGIN;
  if (!games) return undefined;
  const target = new URL(raw);
  let origin: URL;
  try {
    origin = new URL(games);
  } catch {
    throw new UsageError('invalid OGM_GAMES_ORIGIN', 'check api.env');
  }
  if (target.origin !== origin.origin) return undefined;
  const match = /^\/g\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/?$/u.exec(target.pathname);
  if (!match || target.username || target.password || target.hash)
    throw new UsageError('expected a games-host build URL', 'gm help qa open');
  const appOrigin = qaAppOrigin({ ...ctx.env, OGM_ENV_DIR: directory }, ctx.env?.OGM_APP_ORIGIN);
  if (!appOrigin) throw new UsageError('OGM_APP_ORIGIN is required', 'check api.env');
  const qa = readEnvFile(join(directory, session === 'player' ? 'qa-health-player.env' : 'qa.env'));
  if (
    !storageStates &&
    (!qa.OGM_QA_SESSION_COOKIE_NAME ||
      !qa.OGM_QA_SESSION_COOKIE ||
      (qa.OGM_QA_SESSION_EXPIRES && !(Date.parse(qa.OGM_QA_SESSION_EXPIRES) > Date.now())))
  )
    throw new QaSessionRequiredError(session === 'player');
  let app: URL;
  try {
    app = new URL(appOrigin);
  } catch {
    throw new UsageError('invalid OGM_APP_ORIGIN', 'check api.env');
  }
  if (
    !['http:', 'https:'].includes(app.protocol) ||
    app.username ||
    app.password ||
    app.pathname !== '/' ||
    app.search ||
    app.hash
  )
    throw new UsageError('invalid OGM_APP_ORIGIN', 'check api.env');
  const page = new URL(`/g/${encodeURIComponent(match[1]!)}`, app.origin);
  for (const [name, value] of target.searchParams) page.searchParams.append(name, value);
  page.searchParams.set('build', match[2]!);
  const enforce = ctx.env?.OGM_ENFORCE_FRAME_ASSET_AUTH ?? api.OGM_ENFORCE_FRAME_ASSET_AUTH;
  return {
    url: page.href,
    ...(enforce === 'true' || enforce === '1' ? { requireAuthenticated: true } : {}),
    ...(!storageStates
      ? { cookie: { name: qa.OGM_QA_SESSION_COOKIE_NAME!, value: qa.OGM_QA_SESSION_COOKIE!, url: app.origin } }
      : {}),
  };
}
