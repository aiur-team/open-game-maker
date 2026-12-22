#!/usr/bin/env node
// The app origin automated QA opens (#2999), the ops/bin twin of packages/gm-cli/src/qa-origin.ts. QA never runs against
// the public Netlify app (its traffic used up the Netlify credits, 2026-12-14): OGM_QA_APP_ORIGIN (env, then web.env),
// then the tailnet preview (web.env OGM_WEB_PREVIEW_ORIGIN, pre-prod staging), then api.env OGM_APP_ORIGIN; a public
// host is refused unless OGM_QA_ALLOW_PUBLIC=1 (a one-off manual run). Run directly, it prints the origin (exit 65 when
// refused or missing), for the bash and Python checks.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

function envFile(path: string): Record<string, string> {
  let text = '';
  try {
    text = readFileSync(path, 'utf8');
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

export function isPublicAppOrigin(origin: string, extra: readonly (string | undefined)[] = []): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/\.+$/u, '');
  if (
    host === 'makeopen.games' ||
    host.endsWith('.makeopen.games') ||
    host === 'netlify.app' ||
    host.endsWith('.netlify.app')
  )
    return true;
  return extra.some(
    (value) => !!value && URL.canParse(value) && new URL(value).hostname.toLowerCase().replace(/\.+$/u, '') === host,
  );
}

export function qaAppOrigin(env: Record<string, string | undefined> = process.env, explicit?: string): string {
  const dir = env.OGM_ENV_DIR || join(homedir(), '.config/ogm/env');
  const web = envFile(join(dir, 'web.env'));
  const api = envFile(join(dir, 'api.env'));
  const raw =
    explicit || env.OGM_QA_APP_ORIGIN || web.OGM_QA_APP_ORIGIN || web.OGM_WEB_PREVIEW_ORIGIN || api.OGM_APP_ORIGIN;
  if (!raw || !URL.canParse(raw)) throw new Error('no QA app origin: set OGM_WEB_PREVIEW_ORIGIN in web.env');
  const origin = new URL(raw).origin;
  const extra = [web.OGM_PUBLIC_APP_ORIGIN, ...(web.OGM_APP_ALIAS_ORIGINS ?? '').split(/\s+/u)];
  if (isPublicAppOrigin(origin, extra) && env.OGM_QA_ALLOW_PUBLIC !== '1')
    throw new Error(`QA refuses the public app ${origin} (Netlify); it runs against the tailnet preview`);
  return origin;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv[2] === '--preview') {
      const dir = process.env.OGM_ENV_DIR || join(homedir(), '.config', 'ogm', 'env');
      const preview = envFile(join(dir, 'web.env')).OGM_WEB_PREVIEW_ORIGIN;
      if (!preview) throw new Error('no QA preview origin: set OGM_WEB_PREVIEW_ORIGIN in web.env');
      if (!['https:', 'http:'].includes(new URL(preview).protocol)) throw new Error('invalid QA preview origin');
      console.log(qaAppOrigin({ ...process.env, OGM_QA_ALLOW_PUBLIC: undefined }, preview));
    } else {
      console.log(qaAppOrigin(process.env, process.argv[2]));
    }
  } catch (error) {
    console.error(`qa-app-origin: ${(error as Error).message}`);
    process.exitCode = 65;
  }
}
