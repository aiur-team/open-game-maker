import { homedir } from 'node:os';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UsageError } from './command.js';

/**
 * The app origin automated QA opens (#2999; '' when none is configured). QA never runs against the public Netlify app: its traffic used up Kevin's
 * Netlify credits (2026-12-14). The order is OGM_QA_APP_ORIGIN (process env, then web.env), then the tailnet preview
 * (web.env OGM_WEB_PREVIEW_ORIGIN, the pre-prod staging app), then api.env OGM_APP_ORIGIN. A public host
 * (weaver.makeopen.games, makeopen.games, *.netlify.app, or web.env OGM_PUBLIC_APP_ORIGIN / OGM_APP_ALIAS_ORIGINS) is
 * refused unless OGM_QA_ALLOW_PUBLIC=1 is set for a one-off manual run. An explicit --app/--origin is checked the same way.
 */
export function qaAppOrigin(
  env: Record<string, string | undefined> | undefined,
  explicit?: string,
  home = homedir(),
): string {
  const directory = env?.OGM_ENV_DIR || join(home, '.config', 'ogm', 'env');
  const web = readEnvFile(join(directory, 'web.env'));
  const api = readEnvFile(join(directory, 'api.env'));
  const raw =
    explicit ||
    env?.OGM_QA_APP_ORIGIN ||
    web.OGM_QA_APP_ORIGIN ||
    web.OGM_WEB_PREVIEW_ORIGIN ||
    api.OGM_APP_ORIGIN ||
    '';
  if (!raw) return ''; /* callers report a missing origin their own way */
  let origin: string;
  try {
    origin = new URL(raw).origin;
  } catch {
    throw new UsageError(`invalid QA app origin ${raw}`, 'check web.env OGM_WEB_PREVIEW_ORIGIN');
  }
  const publicOrigins = publicQaOrigins(env, home);
  if (isPublicAppOrigin(origin, publicOrigins) && env?.OGM_QA_ALLOW_PUBLIC !== '1')
    throw new UsageError(
      `QA refuses the public app ${origin} (Netlify)`,
      'QA runs against the tailnet preview (web.env OGM_WEB_PREVIEW_ORIGIN); OGM_QA_ALLOW_PUBLIC=1 only for a manual run',
    );
  return origin;
}

/** qaAppOrigin for callers that report a refused or invalid origin as a host problem: '' after telling `report`. */
export function qaAppOriginOrEmpty(
  env: Record<string, string | undefined> | undefined,
  report: (message: string) => void,
) {
  try {
    return qaAppOrigin(env);
  } catch (error) {
    report((error as Error).message);
    return '';
  }
}

/** Configured public app names are forbidden on every port and WebSocket scheme as well. */
export function publicQaOrigins(env: Record<string, string | undefined> | undefined, home = homedir()): string[] {
  const directory = env?.OGM_ENV_DIR || join(home, '.config', 'ogm', 'env');
  const web = readEnvFile(join(directory, 'web.env'));
  return [web.OGM_PUBLIC_APP_ORIGIN ?? '', ...(web.OGM_APP_ALIAS_ORIGINS ?? '').split(/\s+/u)].filter(Boolean);
}

export function isPublicAppOrigin(origin: string, extra: readonly (string | undefined)[] = []): boolean {
  let host: string;
  try {
    host = new URL(origin).hostname.toLowerCase().replace(/\.+$/u, '');
  } catch {
    return false;
  }
  if (
    host === 'makeopen.games' ||
    host.endsWith('.makeopen.games') ||
    host === 'netlify.app' ||
    host.endsWith('.netlify.app')
  )
    return true;
  return extra.some((value) => {
    if (!value) return false;
    try {
      return new URL(value).hostname.toLowerCase().replace(/\.+$/u, '') === host;
    } catch {
      return false;
    }
  });
}

/* A local env reader: importing publish/index.js here made a cycle through command.ts (CommandError used before init). */
function readEnvFile(file: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/u)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/u.exec(line);
    if (match) values[match[1]!] = match[2]!.replace(/^"(.*)"$/u, '$1');
  }
  return values;
}
