#!/usr/bin/env node
// Print Netlify's _redirects for the deploy payload: send the old Netlify hostname and every alias domain to the
// configured public app origin, refuse every asset-byte route, proxy only /api and /auth to the API (same-site, so
// cookies and passkeys work in Safari), then serve the static SPA.
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { readAppAliasOrigins, readProxyOrigins, readPublicAppOrigin } from './games-origin.mjs';

const RETIRED_APP_ORIGIN = 'https://ogm2000.netlify.app';

// Game bytes, media and blobs come from the asset origin; one reaching Netlify fails loudly instead of billing (#3305).
export const BYTE_ROUTES = [
  '/api/v1/artifacts/bytes/*',
  '/api/v1/artifacts/live-bytes/*',
  '/api/v1/artifacts/preview-bytes/*',
  '/api/v1/artifacts/media/*',
  '/api/v1/artifacts/blob/*',
  // Not '/blobs/*': Netlify applies that to '/blobs' too, and a game's short address may be exactly that (#3969).
  '/blobs/sha256/*',
];
const PROXIED = ['/api', '/auth'];

export function renderRedirects(publicAppOrigin, aliasOrigins, apiProxyOrigin) {
  return [
    ...[RETIRED_APP_ORIGIN, ...aliasOrigins].map((origin) => `${origin}/*  ${publicAppOrigin}/:splat  301!`),
    ...BYTE_ROUTES.map((route) => `${route}  /404  404!`),
    ...PROXIED.map((path) => `${path}/*  ${apiProxyOrigin}${path}/:splat  200`),
    '/*  /index.html  200',
    '',
  ].join('\n');
}

const pattern = (from) =>
  new RegExp(
    `^${from
      .split('/')
      .map((part) =>
        part === '*' ? '.*' : part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'),
      )
      .join('/')}$`,
    'u',
  );

/** Refuse rules that would carry anything but /api JSON and /auth through Netlify, above all an asset byte. */
export function checkRedirects(text) {
  const rules = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/u))
    .filter(([from]) => from.startsWith('/'));
  for (const [from, to = ''] of rules) {
    if (/^https?:/u.test(to) && !PROXIED.some((path) => from === `${path}/*` && to.endsWith(`${path}/:splat`))) {
      throw new Error(`_redirects proxies ${from}; only /api/* and /auth/* may reach the API through Netlify`);
    }
  }
  for (const route of BYTE_ROUTES) {
    const sample = route.replace('*', 'sha256/0');
    const first = rules.find(([from]) => pattern(from).test(sample));
    if (!first || first[2] !== '404!') throw new Error(`_redirects must refuse ${route} with 404! before any proxy`);
  }
  return text;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const envDir = process.env.OGM_ENV_DIR || join(homedir(), '.config', 'ogm', 'env');
  try {
    const { apiProxy } = readProxyOrigins(envDir);
    process.stdout.write(
      checkRedirects(renderRedirects(readPublicAppOrigin(envDir), readAppAliasOrigins(envDir), apiProxy)),
    );
  } catch (error) {
    process.stderr.write(`deploy: ${error.message}\n`);
    process.exit(1);
  }
}
