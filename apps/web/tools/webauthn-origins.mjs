#!/usr/bin/env node
// Write /.well-known/webauthn into the deploy payload: WebAuthn related origins (#2948). It lets the internal preview
// (OGM_WEB_PREVIEW_ORIGIN in web.env) use the app's passkeys. The host stays out of the repo (#317); with no preview
// configured, no file is written.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL, URL } from 'node:url';

import { readEnvValue } from './games-origin.mjs';

const NAME = 'OGM_WEB_PREVIEW_ORIGIN';

export function writeWebauthnOrigins(envDir, payloadDir) {
  const file = join(envDir, 'web.env');
  const raw = existsSync(file) ? readEnvValue(file, NAME) : '';
  if (!raw) return false;
  const url = URL.canParse(raw) ? new URL(raw) : undefined;
  if (url?.protocol !== 'https:' || url.origin !== raw.replace(/\/$/, '')) {
    throw new Error(`${NAME} in ${file} must be a bare https origin`);
  }
  mkdirSync(join(payloadDir, '.well-known'), { recursive: true });
  writeFileSync(join(payloadDir, '.well-known', 'webauthn'), `${JSON.stringify({ origins: [url.origin] })}\n`);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const envDir = process.env.OGM_ENV_DIR || join(homedir(), '.config', 'ogm', 'env');
  try {
    if (!process.argv[2]) throw new Error('usage: webauthn-origins.mjs <deploy payload dir>');
    writeWebauthnOrigins(envDir, process.argv[2]);
  } catch (error) {
    process.stderr.write(`deploy: ${error.message}\n`);
    process.exit(1);
  }
}
