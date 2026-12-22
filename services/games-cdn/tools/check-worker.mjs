#!/usr/bin/env node
// Checks the games Worker (#3324) at one address, as the API and as a stranger: each build named here is there whole,
// and none of it opens without a play token for that build. ogm-games-cdn-deploy runs it before the switch and after it.
// usage: PLAY_TOKEN_SECRET=<the API's> APP_ORIGIN=<the app's> check-worker.mjs <origin> [<game>/<build>...]
import { Buffer } from 'node:buffer';
import { createHash, createHmac } from 'node:crypto';
import process from 'node:process';
import { pathToFileURL, URL } from 'node:url';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * `builds` are `<game>/<build>`. Resolves with the number of files they list and how scripts are compressed on the way;
 * throws the first thing that is wrong.
 */
export async function checkWorker({ origin, secret, appOrigin, builds = [], fetch = globalThis.fetch }) {
  const sign = (game, build, seconds, key = secret) => {
    const claims = { g: game, v: build, u: 'deploy-check', exp: Math.floor(Date.now() / 1000) + seconds };
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
  };
  const get = (path, token) => {
    const url = new URL(path, origin);
    if (token) url.searchParams.set('t', token);
    return fetch(url, { redirect: 'error', signal: globalThis.AbortSignal.timeout(20_000) });
  };
  const status = async (path, token, wanted, who) => {
    const response = await get(path, token);
    await response.body?.cancel();
    if (response.status !== wanted) throw new Error(`${path} answers ${response.status} to ${who}, not ${wanted}`);
  };
  /** Everyone without a token for this very build gets the same refusal. */
  const guarded = async (root, names) => {
    const [, game, build] = root.split('/');
    for (const name of names) {
      await status(`${root}${name}`, undefined, 403, 'no token');
      await status(`${root}${name}`, sign(game, build, -1), 403, 'an expired token');
      await status(`${root}${name}`, sign(game, `${build}x`, 600), 403, "another version's token");
      await status(`${root}${name}`, sign(game, build, 600, 'x'.repeat(40)), 403, 'a forged token');
    }
  };
  const nobody = '/g/nobody/nothing/';
  await guarded(nobody, ['index.html', 'files.json', `${sha256('')}.js`]);
  await status(`${nobody}index.html`, sign('nobody', 'nothing', 600), 404, 'a token for a build that is not there');

  let files = 0;
  let scripts = 'not compressed';
  for (const name of builds) {
    const [game, build] = name.split('/');
    const root = `/g/${game}/${build}/`;
    const token = sign(game, build, 600);
    const entry = await get(`${root}index.html`, token);
    if (entry.status === 404) throw new Error(`${name} is not on Cloudflare; run ogm-games-upload`);
    const policy = entry.headers.get('content-security-policy') ?? '';
    const ancestors = /frame-ancestors ([^;]*)/u.exec(policy)?.[1]?.split(' ') ?? [];
    if (entry.status !== 200 || entry.headers.get('cache-control') !== 'no-store, no-transform')
      throw new Error(`${root}index.html answers ${entry.status}, ${entry.headers.get('cache-control')}`);
    if (!ancestors.includes(appOrigin))
      throw new Error(`${appOrigin} may not show a game; APP_ORIGINS is "${ancestors}"`);
    const runtime = new URL(/script-src [^;]* (https?:[^\s;]+\/frame-runtime\/[^\s;]+)/u.exec(policy)?.[1] ?? '');
    const list = await get(`${root}files.json`, token);
    if (list.status !== 200) throw new Error(`${root}files.json answers ${list.status}`);
    const listed = (await list.json()).files;
    const page = listed['index.html?frameObserver=2']?.key;
    if (!page) throw new Error(`${root}files.json names no first page`);
    for (const [path, hash, cache] of [
      [runtime.pathname, runtime.pathname.slice(-67, -3), 'public, max-age=31536000, immutable'],
      [`${root}${page}`, page.slice(0, 64), 'private, max-age=31536000, immutable, no-transform'],
    ]) {
      const file = await get(path, path.startsWith(root) ? token : undefined);
      if (file.status !== 200 || file.headers.get('cache-control') !== cache)
        throw new Error(`${path} answers ${file.status}, ${file.headers.get('cache-control')}`);
      if (sha256(Buffer.from(await file.arrayBuffer())) !== hash) throw new Error(`${path} is not the file it names`);
      if (path === runtime.pathname) scripts = file.headers.get('content-encoding') ?? scripts;
    }
    await guarded(root, ['index.html', 'files.json', page]);
    await status(`${root}${sha256(name)}.js`, token, 404, 'a made-up file name');
    files += Object.keys(listed).length;
  }
  return { files, scripts };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [origin, ...builds] = process.argv.slice(2);
  const { PLAY_TOKEN_SECRET: secret, APP_ORIGIN } = process.env;
  try {
    if (!origin || !secret || !APP_ORIGIN) throw new Error('set PLAY_TOKEN_SECRET and APP_ORIGIN, and name an origin');
    const { files, scripts } = await checkWorker({ origin, secret, appOrigin: new URL(APP_ORIGIN).origin, builds });
    process.stdout.write(
      `PASS ${builds.length} live games with ${files} files, and nothing without a token; scripts: ${scripts}\n`,
    );
  } catch (error) {
    process.stdout.write(`FAIL ${error.message}\n`);
    process.exitCode = 1;
  }
}
