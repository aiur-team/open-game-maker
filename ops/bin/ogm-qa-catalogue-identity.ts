#!/usr/bin/env node
// Print the deployed web and API SHAs without exposing the QA session.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { qaAppOrigin } from './qa-app-origin.ts';

function readEnv(path: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (match) values[match[1]] = match[2].replace(/^"(.*)"$/, '$1');
  }
  return values;
}

try {
  const dir = process.env.OGM_ENV_DIR || join(homedir(), '.config/ogm/env');
  const api = readEnv(join(dir, 'api.env'));
  const qa = readEnv(join(dir, 'qa.env'));
  if (!qa.OGM_QA_SESSION_COOKIE_NAME || !qa.OGM_QA_SESSION_COOKIE) throw new Error();
  const origin = qaAppOrigin({ ...process.env, OGM_ENV_DIR: dir });
  const response = await fetch(`${origin}/api/catalog/identity`, {
    headers: { cookie: `${qa.OGM_QA_SESSION_COOKIE_NAME}=${qa.OGM_QA_SESSION_COOKIE}`, 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    const code =
      body && typeof body === 'object' && 'error' in body && body.error === 'catalog_unavailable'
        ? ' catalogue index unavailable'
        : '';
    throw new Error(`catalogue identity HTTP ${response.status}${code}`);
  }
  const { version } = await response.json();
  if (typeof version !== 'string' || !/^[0-9a-f]{40}$/.test(version)) throw new Error();
  const marker = await fetch(`${origin}/ogm-build.json`, {
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!marker.ok) throw new Error(`web deployment marker HTTP ${marker.status}`);
  const { sha } = await marker.json();
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) throw new Error();
  process.stdout.write(`${sha} ${version}\n`);
} catch (error) {
  const message =
    error instanceof Error && /^(catalogue identity HTTP|web deployment marker HTTP)/.test(error.message)
      ? error.message
      : 'deployment identity unavailable';
  process.stderr.write(`${message}\n`);
  process.exitCode = 75;
}
