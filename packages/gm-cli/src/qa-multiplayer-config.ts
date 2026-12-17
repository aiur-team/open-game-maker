import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { ConfigError, loadEnv } from '@ogm/config';

import { UsageError } from './command.js';
import { isPublicAppOrigin, publicQaOrigins, qaAppOrigin } from './qa-origin.js';
import type { MatchEvidence, MultiplayerJourney, Pair } from './qa-multiplayer-types.js';

export function forbiddenHost(raw: string, extra: readonly string[] = []): boolean {
  try {
    new URL(raw);
    return isPublicAppOrigin(raw, extra);
  } catch {
    return true;
  }
}

export function multiplayerPublicOrigins(env: Record<string, string | undefined>, home?: string): string[] {
  return publicQaOrigins(env, home);
}

export function multiplayerOrigin(raw: unknown, env: Record<string, string | undefined>, home?: string): string {
  if (typeof raw !== 'string' || !raw) throw new UsageError('--origin is required', 'gm help qa multiplayer');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UsageError('invalid QA origin', 'gm help qa multiplayer');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new UsageError('the QA origin must be an http(s) origin', 'gm help qa multiplayer');
  if (forbiddenHost(url.href, multiplayerPublicOrigins(env, home)))
    throw new UsageError('public app hosts are forbidden for QA', 'use a local or tailnet origin');
  return qaAppOrigin({ ...env, OGM_QA_ALLOW_PUBLIC: undefined }, url.origin, home);
}

export function qaAccountDomain(env: Record<string, string | undefined>): string {
  try {
    const values = loadEnv('gm qa multiplayer', { OGM_QA_ACCOUNT_DOMAIN: { kind: 'string' } }, env);
    const domain = values.OGM_QA_ACCOUNT_DOMAIN.toLowerCase().replace(/\.+$/u, '');
    if (!/^(?=.{1,253}$)[a-z0-9]+(?:[a-z0-9.-]*[a-z0-9])?$/u.test(domain)) throw new Error('invalid domain');
    return domain;
  } catch {
    throw new UsageError('the fixed QA account domain is required', 'set OGM_QA_ACCOUNT_DOMAIN');
  }
}

export function sessionPaths(env: Record<string, string | undefined>, cwd: string): Pair<string> {
  let maker: string;
  let player: string;
  try {
    const values = loadEnv(
      'gm qa multiplayer',
      {
        OGM_QA_MAKER_STORAGE_STATE: { kind: 'path' },
        OGM_QA_PLAYER_STORAGE_STATE: { kind: 'path' },
      },
      env,
    );
    maker = values.OGM_QA_MAKER_STORAGE_STATE;
    player = values.OGM_QA_PLAYER_STORAGE_STATE;
  } catch (error) {
    if (error instanceof ConfigError)
      throw new UsageError(
        'two fixed QA account storage states are required',
        'set OGM_QA_MAKER_STORAGE_STATE and OGM_QA_PLAYER_STORAGE_STATE',
      );
    throw error;
  }
  try {
    const paths: Pair<string> = [realpathSync(resolve(cwd, maker)), realpathSync(resolve(cwd, player))];
    if (paths[0] === paths[1]) throw new Error('duplicate');
    return paths;
  } catch {
    throw new UsageError(
      'two distinct readable QA storage states are required',
      'provision separate maker and player sessions',
    );
  }
}

export async function loadMultiplayerJourney(path: string, cwd: string): Promise<MultiplayerJourney> {
  const journey = (await import(pathToFileURL(resolve(cwd, path)).href)) as Partial<MultiplayerJourney>;
  if (typeof journey.install !== 'function' || typeof journey.play !== 'function')
    throw new UsageError('journey must export install and play functions', 'see gm-qa-multiplayer');
  return journey as MultiplayerJourney;
}

export function validMatchEvidence(value: MatchEvidence): boolean {
  if (!Array.isArray(value?.attacks) || value.attacks.length !== 2 || !Array.isArray(value.ended)) return false;
  const [first, second] = value.attacks;
  return Boolean(
    first &&
    second &&
    typeof first.id === 'string' &&
    first.id &&
    first.id === second.id &&
    Number.isInteger(first.from) &&
    Number.isInteger(first.to) &&
    first.from !== first.to &&
    first.from === second.from &&
    first.to === second.to &&
    value.ended.length === 2 &&
    value.ended.every((ended) => ended === true),
  );
}
