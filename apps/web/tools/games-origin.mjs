#!/usr/bin/env node
// Read deploy settings from <env dir>/web.env. The CLI prints the games origin by default.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL, URL } from 'node:url';

// Read only this name; never echo other lines, since unit files also hold secrets.
export function readEnvValue(file, name) {
  const lines = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.startsWith(`${name}=`));
  return (lines.at(-1) ?? '')
    .slice(name.length + 1)
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2');
}

// web.env holds the value; the matching name in the serving unit's env file must agree when that file exists.
function readOrigin(envDir, name, servingUnit) {
  const file = join(envDir, 'web.env');
  if (!existsSync(file)) throw new Error(`${name} is not set: ${file} is missing (run ogm-env-init web)`);
  const raw = readEnvValue(file, name);
  if (!raw) throw new Error(`${name} is not set in ${file}`);
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} in ${file} is not a URL`);
  }
  // The deployed app is served over HTTPS, so games and browser API requests also need HTTPS.
  if (url.protocol !== 'https:' || url.origin !== raw.replace(/\/$/, '')) {
    throw new Error(`${name} in ${file} must be a bare https origin`);
  }
  if (servingUnit) {
    const [unitFile, unitName] = servingUnit;
    const servingFile = join(envDir, unitFile);
    const accepted = existsSync(servingFile) ? readEnvValue(servingFile, unitName).replace(/\/$/, '') : '';
    if (accepted && accepted !== url.origin) {
      throw new Error(`${name} in ${file} differs from ${unitName} in ${servingFile}`);
    }
  }
  return url.origin;
}

// Rooms accepts only draft URLs on its OGM_GAMES_ORIGIN; a stale web.env would ship an app whose drafts it drops.
export const readGamesOrigin = (envDir) => readOrigin(envDir, 'VITE_GAMES_ORIGIN', ['rooms.env', 'OGM_GAMES_ORIGIN']);

const isNetlifyHost = (host) => host === 'netlify.app' || host.endsWith('.netlify.app');

// The public app proxies only /api and /auth through Netlify, same-site, to OGM_API_PROXY_ORIGIN (#3305). Game bytes,
// media and blobs never cross Netlify: the app reads them from VITE_ASSET_ORIGIN, which the API serves with signed
// tokens instead of the app's cookie.
export function readProxyOrigins(envDir) {
  const webFile = join(envDir, 'web.env');
  if (existsSync(webFile) && readEnvValue(webFile, 'VITE_API_ORIGIN')) {
    throw new Error('VITE_API_ORIGIN must be empty: the public app reaches the API through its /api proxy');
  }
  const appHost = new URL(readPublicAppOrigin(envDir)).hostname;
  const aliasHosts = readAppAliasOrigins(envDir).map((origin) => new URL(origin).hostname);
  const apiProxy = readOrigin(envDir, 'OGM_API_PROXY_ORIGIN');
  const proxyHost = new URL(apiProxy).hostname;
  if (proxyHost === appHost || aliasHosts.includes(proxyHost) || isNetlifyHost(proxyHost)) {
    throw new Error('OGM_API_PROXY_ORIGIN must name the API host, not the app or Netlify');
  }
  const asset = readOrigin(envDir, 'VITE_ASSET_ORIGIN');
  const assetHost = new URL(asset).hostname;
  if (assetHost === appHost || aliasHosts.includes(assetHost) || isNetlifyHost(assetHost)) {
    throw new Error('VITE_ASSET_ORIGIN must name a separate non-Netlify host: asset bytes never cross Netlify');
  }
  const apiFile = join(envDir, 'api.env');
  if (existsSync(apiFile)) {
    if (readEnvValue(apiFile, 'OGM_PUBLIC_API_ORIGIN')) {
      throw new Error('OGM_PUBLIC_API_ORIGIN in api.env must be empty when the app proxies /api');
    }
    if (readEnvValue(apiFile, 'OGM_PUBLIC_ASSET_ORIGIN').replace(/\/$/, '') !== asset) {
      throw new Error('VITE_ASSET_ORIGIN differs from OGM_PUBLIC_ASSET_ORIGIN in api.env');
    }
  }
  return { apiProxy, asset };
}

// The games Worker (#3324) that serves published games once it holds every live build's files (docs/ops/asset-cdn.md).
// Empty keeps them on the games host. Only the Cloudflare build of the app reads it (#3644).
export function readGamesCdnOrigin(envDir) {
  const file = join(envDir, 'web.env');
  const name = 'VITE_GAMES_CDN_ORIGIN';
  if (!existsSync(file) || !readEnvValue(file, name)) return '';
  const origin = readOrigin(envDir, name);
  if (origin === readPublicAppOrigin(envDir)) throw new Error(`${name} must name the games Worker, not the app`);
  return origin;
}

// The public site (apps/site), whose /agent address Settings gives to a person's own agent. Empty: the app's /agent.md.
export function readSiteOrigin(envDir) {
  const file = join(envDir, 'web.env');
  const name = 'VITE_SITE_ORIGIN';
  return existsSync(file) && readEnvValue(file, name) ? readOrigin(envDir, name) : '';
}

// The custom domain is deployment configuration, so previews and self-hosted deployments do not bake in this host's URL.
// It is the one app origin the services trust (#1297): the games host's frame-ancestors, the API's auth origin and the
// rooms CORS origin must each list it, or a deploy would ship an app whose games show Try again.
export function readPublicAppOrigin(envDir) {
  const origin = readOrigin(envDir, 'OGM_PUBLIC_APP_ORIGIN');
  // A unit file on this host must name the app; one that is absent belongs to a host that is not this one.
  for (const unit of ['games.env', 'api.env', 'rooms.env']) {
    const file = join(envDir, unit);
    if (!existsSync(file)) continue;
    const listed = readEnvValue(file, 'OGM_APP_ORIGIN').split(/\s+/).filter(Boolean);
    if (!listed.some((value) => value.replace(/\/$/, '') === origin)) {
      throw new Error(`OGM_APP_ORIGIN in ${file} does not list OGM_PUBLIC_APP_ORIGIN ${origin}`);
    }
  }
  return origin;
}

// Other domains the app site answers on (the bare domain, an old name): each 301s to OGM_PUBLIC_APP_ORIGIN, so a
// player only ever runs the app on the origin the services trust.
export function readAppAliasOrigins(envDir) {
  const name = 'OGM_APP_ALIAS_ORIGINS';
  const file = join(envDir, 'web.env');
  const raw = existsSync(file) ? readEnvValue(file, name) : '';
  const canonical = readPublicAppOrigin(envDir);
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .map((value) => {
      let url;
      try {
        url = new URL(value);
      } catch {
        throw new Error(`${name} in ${file} holds a value that is not a URL`);
      }
      if (url.protocol !== 'https:' || url.origin !== value.replace(/\/$/, '')) {
        throw new Error(`${name} in ${file} must hold bare https origins`);
      }
      if (url.origin === canonical) throw new Error(`${name} in ${file} lists OGM_PUBLIC_APP_ORIGIN itself`);
      return url.origin;
    });
}

export function readInstanceAllAssets(envDir) {
  const name = 'OGM_INSTANCE_ALL_ASSETS';
  const file = join(envDir, 'web.env');
  if (!existsSync(file)) throw new Error(`${name} is not set: ${file} is missing (run ogm-env-init web)`);
  const raw = readEnvValue(file, name);
  if (raw === '' || raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new Error(`${name} in ${file} expected true, false, 1, or 0`);
}

// The private game chat (#2973) is opt-in per host. The public app and the tailnet preview read the same value (#3781).
export function readPrivateGameConversation(envDir) {
  const name = 'VITE_PRIVATE_GAME_CONVERSATION';
  const file = join(envDir, 'web.env');
  if (!existsSync(file)) return false;
  const raw = readEnvValue(file, name);
  if (raw === '' || raw === '0') return false;
  if (raw === '1') return true;
  throw new Error(`${name} in ${file} expected 1 or 0`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const envDir = process.env.OGM_ENV_DIR || join(homedir(), '.config', 'ogm', 'env');
  try {
    const mode = process.argv[2];
    if (mode === '--instance-all-assets') process.stdout.write(`${Number(readInstanceAllAssets(envDir))}\n`);
    else if (mode === '--private-game-conversation')
      process.stdout.write(`${Number(readPrivateGameConversation(envDir))}\n`);
    else if (mode === '--asset-origin') process.stdout.write(`${readProxyOrigins(envDir).asset}\n`);
    else if (mode === '--games-cdn-origin') process.stdout.write(`${readGamesCdnOrigin(envDir)}\n`);
    else if (mode === '--site-origin') process.stdout.write(`${readSiteOrigin(envDir)}\n`);
    else if (mode === undefined) process.stdout.write(`${readGamesOrigin(envDir)}\n`);
    else
      throw new Error(
        `usage: ${process.argv[1]} [--asset-origin | --games-cdn-origin | --instance-all-assets | --private-game-conversation | --site-origin]`,
      );
  } catch (error) {
    process.stderr.write(`deploy: ${error.message}\n`);
    process.exit(1);
  }
}
