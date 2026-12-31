// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  readGamesCdnOrigin,
  readAppAliasOrigins,
  readGamesOrigin,
  readInstanceAllAssets,
  readPrivateGameConversation,
  readProxyOrigins,
  readPublicAppOrigin,
  readSiteOrigin,
} from '../tools/games-origin.mjs';

async function envDir(contents?: string, rooms?: string, api?: string, games?: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ogm-web-env-'));
  if (contents !== undefined) await writeFile(join(dir, 'web.env'), contents);
  if (rooms !== undefined) await writeFile(join(dir, 'rooms.env'), rooms);
  if (api !== undefined) await writeFile(join(dir, 'api.env'), api);
  if (games !== undefined) await writeFile(join(dir, 'games.env'), games);
  return dir;
}

async function readFrom(contents?: string, rooms?: string): Promise<() => string> {
  const dir = await envDir(contents, rooms);
  return () => readGamesOrigin(dir);
}

function runCli(dir: string, tool = 'games-origin.mjs', args: string[] = []) {
  return spawnSync(process.execPath, [fileURLToPath(new URL(`../tools/${tool}`, import.meta.url)), ...args], {
    encoding: 'utf8',
    env: { OGM_ENV_DIR: dir },
  });
}

// deploy.sh must never fall back to the 127.0.0.1 default, which a phone cannot reach.
describe('deploy games origin', () => {
  it('reads the last VITE_GAMES_ORIGIN and nothing else', async () => {
    const read = await readFrom(
      'OTHER=secret\nVITE_GAMES_ORIGIN=https://old.example:1\nVITE_GAMES_ORIGIN="https://games.example:10000/"\n',
    );

    expect(read()).toBe('https://games.example:10000');
  });

  it('refuses a missing file or a blank value', async () => {
    expect(await readFrom()).toThrow(/web\.env is missing/);
    expect(await readFrom('VITE_GAMES_ORIGIN=\n')).toThrow(/not set/);
  });

  it('refuses an http origin or one with a path, which the deployed app cannot frame', async () => {
    expect(await readFrom('VITE_GAMES_ORIGIN=http://127.0.0.1:10000\n')).toThrow(/https origin/);
    expect(await readFrom('VITE_GAMES_ORIGIN=https://games.example/play\n')).toThrow(/https origin/);
    expect(await readFrom('VITE_GAMES_ORIGIN=games.example\n')).toThrow(/not a URL/);
  });

  it('never puts another line of the file into the error', async () => {
    const read = await readFrom('OGM_SECRET=do-not-print\n');

    expect(read).toThrow(/not set/);
    expect(read).not.toThrow(/do-not-print/);
  });

  it('refuses a web.env origin rooms would not accept draft URLs from', async () => {
    const web = 'VITE_GAMES_ORIGIN=https://games.example:10000\n';

    expect(await readFrom(web, 'OGM_GAMES_ORIGIN=https://new.example:10000\n')).toThrow(
      /differs from OGM_GAMES_ORIGIN/,
    );
    expect((await readFrom(web, 'OGM_GAMES_ORIGIN=https://games.example:10000/\n'))()).toBe(
      'https://games.example:10000',
    );
    expect((await readFrom(web, 'OGM_GAMES_ORIGIN=\n'))()).toBe('https://games.example:10000');
  });

  // deploy.sh captures stdout and relies on a non-zero exit to stop before building.
  it('prints only the origin from the command line, and fails loudly without one', async () => {
    const ok = runCli(await envDir('VITE_GAMES_ORIGIN=https://games.example:10000\n'));
    expect([ok.status, ok.stdout, ok.stderr]).toEqual([0, 'https://games.example:10000\n', '']);

    const missing = runCli(await envDir());
    expect([missing.status, missing.stdout]).toEqual([1, '']);
    expect(missing.stderr).toMatch(/^deploy: VITE_GAMES_ORIGIN is not set/);
  });

  // The guard only helps if deploy.sh calls it before building and hands its output to the build.
  it('stops deploy.sh before the build and bakes the origin into it', async () => {
    const script = fileURLToPath(new URL('../tools/deploy.sh', import.meta.url));
    const run = spawnSync('bash', [script, '--dry-run'], {
      encoding: 'utf8',
      env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, OGM_ENV_DIR: await envDir() },
    });

    expect([run.status, run.stdout]).toEqual([1, '']);
    expect(run.stderr).toMatch(/^deploy: VITE_GAMES_ORIGIN is not set/);
    expect(readFileSync(script, 'utf8')).toContain(
      'VITE_GAMES_ORIGIN="$GAMES_ORIGIN" VITE_INSTANCE_LOGO_URL="$INSTANCE_LOGO_URL"',
    );
  });
});

describe('instance asset mode', () => {
  it('defaults to every host-library asset and accepts the config boolean forms', async () => {
    expect(readInstanceAllAssets(await envDir(''))).toBe(true);
    expect(readInstanceAllAssets(await envDir('OGM_INSTANCE_ALL_ASSETS=1\n'))).toBe(true);
    expect(readInstanceAllAssets(await envDir('OGM_INSTANCE_ALL_ASSETS=true\n'))).toBe(true);
    expect(readInstanceAllAssets(await envDir('OGM_INSTANCE_ALL_ASSETS=0\n'))).toBe(false);
    expect(readInstanceAllAssets(await envDir('OGM_INSTANCE_ALL_ASSETS=false\n'))).toBe(false);
  });

  it('rejects an invalid value without echoing another web.env line', async () => {
    const dir = await envDir('OGM_SECRET=do-not-print\nOGM_INSTANCE_ALL_ASSETS=sometimes\n');

    expect(() => readInstanceAllAssets(dir)).toThrow(/expected true, false, 1, or 0/);
    expect(() => readInstanceAllAssets(dir)).not.toThrow(/do-not-print/);
  });

  it('prints the resolved mode for deploy.sh', async () => {
    const enabled = runCli(await envDir(''), 'games-origin.mjs', ['--instance-all-assets']);
    const disabled = runCli(await envDir('OGM_INSTANCE_ALL_ASSETS=0\n'), 'games-origin.mjs', ['--instance-all-assets']);

    expect([enabled.status, enabled.stdout, enabled.stderr]).toEqual([0, '1\n', '']);
    expect([disabled.status, disabled.stdout, disabled.stderr]).toEqual([0, '0\n', '']);
  });
});

// #3305: the 12-17 deploy failed this preflight because it still assumed a public API host. The public app now proxies
// /api and /auth through Netlify and reads asset bytes from a separate origin that is never the app or Netlify.
describe('deploy proxy and asset origins', () => {
  const games = 'VITE_GAMES_ORIGIN=https://games.example.test:10000\nOGM_PUBLIC_APP_ORIGIN=https://app.example.test\n';
  const web = `${games}OGM_API_PROXY_ORIGIN=https://api.example.test:8443\nVITE_ASSET_ORIGIN=https://api.example.test:8443\n`;
  const api = 'OGM_APP_ORIGIN=https://app.example.test\n';
  const redirects =
    'https://ogm2000.netlify.app/*  https://app.example.test/:splat  301!\n' +
    '/api/v1/artifacts/bytes/*  /404  404!\n' +
    '/api/v1/artifacts/live-bytes/*  /404  404!\n' +
    '/api/v1/artifacts/preview-bytes/*  /404  404!\n' +
    '/api/v1/artifacts/media/*  /404  404!\n' +
    '/api/v1/artifacts/blob/*  /404  404!\n' +
    '/blobs/sha256/*  /404  404!\n' +
    '/api/*  https://api.example.test:8443/api/:splat  200\n' +
    '/auth/*  https://api.example.test:8443/auth/:splat  200\n' +
    '/*  /index.html  200\n';

  it('refuses an asset origin on the app host, an alias or Netlify, and a direct API origin', async () => {
    for (const [contents, error] of [
      [games, /OGM_API_PROXY_ORIGIN is not set/],
      [`${games}OGM_API_PROXY_ORIGIN=https://api.example.test:8443\n`, /VITE_ASSET_ORIGIN is not set/],
      [`${web}VITE_API_ORIGIN=https://api.example.test:8443\n`, /VITE_API_ORIGIN must be empty/],
      [`${web}VITE_ASSET_ORIGIN=http://api.example.test:8443\n`, /https origin/],
      [`${web}VITE_ASSET_ORIGIN=https://app.example.test:8443\n`, /separate non-Netlify host/],
      [`${web}VITE_ASSET_ORIGIN=https://ogm.netlify.app\n`, /separate non-Netlify host/],
      [
        `${web}OGM_APP_ALIAS_ORIGINS=https://bare.example.test\nVITE_ASSET_ORIGIN=https://bare.example.test\n`,
        /separate non-Netlify host/,
      ],
      [`${web}OGM_API_PROXY_ORIGIN=https://app.example.test\n`, /must name the API host/],
    ] as const) {
      const dir = await envDir(contents);
      expect(() => readProxyOrigins(dir)).toThrow(error);
    }
  });

  it('requires the API to serve the same asset origin and to leave the direct API origin unset', async () => {
    expect(() => readProxyOrigins('/nonexistent')).toThrow(/web\.env is missing/);
    for (const [settings, error] of [
      [api, /differs from OGM_PUBLIC_ASSET_ORIGIN/],
      [`${api}OGM_PUBLIC_ASSET_ORIGIN=https://old.example.test:8443\n`, /differs from OGM_PUBLIC_ASSET_ORIGIN/],
      [
        `${api}OGM_PUBLIC_ASSET_ORIGIN=https://api.example.test:8443\nOGM_PUBLIC_API_ORIGIN=https://api.example.test:8443\n`,
        /OGM_PUBLIC_API_ORIGIN in api\.env must be empty/,
      ],
    ] as const) {
      const dir = await envDir(web, undefined, settings);
      expect(() => readProxyOrigins(dir)).toThrow(error);
    }
    const same = await envDir(web, undefined, `${api}OGM_PUBLIC_ASSET_ORIGIN=https://api.example.test:8443/\n`);
    expect(readProxyOrigins(same)).toEqual({
      apiProxy: 'https://api.example.test:8443',
      asset: 'https://api.example.test:8443',
    });
    const cli = runCli(same, 'games-origin.mjs', ['--asset-origin']);
    expect([cli.status, cli.stdout, cli.stderr]).toEqual([0, 'https://api.example.test:8443\n', '']);
  });

  it('renders only the /api and /auth proxies behind the byte-route guards', async () => {
    const run = runCli(await envDir(web), 'redirects.mjs');
    expect([run.status, run.stdout, run.stderr]).toEqual([0, redirects, '']);
  });

  it('prints the proxy rules for a public dry run, while preview builds never require the proxy origins', async () => {
    const script = fileURLToPath(new URL('../tools/deploy.sh', import.meta.url));
    const commands = await mkdtemp(join(tmpdir(), 'ogm-web-commands-'));
    await writeFile(join(commands, 'pnpm'), '#!/usr/bin/env bash\nexit 73\n', { mode: 0o755 });
    const missing = await envDir(games);
    const configured = await envDir(web);
    const run = (args: string[], dir: string) =>
      spawnSync('bash', [script, ...args], {
        encoding: 'utf8',
        env: { PATH: `${commands}:${dirname(process.execPath)}:/usr/bin:/bin`, OGM_ENV_DIR: dir },
      });

    expect(run(['--dry-run'], missing).stderr).toMatch(/^deploy: OGM_API_PROXY_ORIGIN is not set/m);
    const dryRun = run(['--dry-run'], configured);
    expect(dryRun.stdout).toBe(
      'games origin: https://games.example.test:10000 (OGM_APP_ORIGIN in games.env must list this app for frame-ancestors)\n' +
        'instance assets: every host-library asset used by the screens is enabled\n' +
        redirects,
    );
    const preview = run(['--stage', join(configured, 'stage')], missing);
    expect(preview.status).toBe(1);
    expect(preview.stderr).toMatch(/^deploy: required host-local directory is missing:/m);
    expect(readFileSync(script, 'utf8')).toContain(`VITE_API_ORIGIN='' VITE_ASSET_ORIGIN="$ASSET_ORIGIN"`);
  });
});

describe('games Worker origin', () => {
  const app = 'OGM_PUBLIC_APP_ORIGIN=https://app.example.test\n';
  it('is optional, and refuses the app itself or anything but a bare https origin', async () => {
    expect(readGamesCdnOrigin(await envDir(app))).toBe('');
    expect(readGamesCdnOrigin(await envDir(`${app}VITE_GAMES_CDN_ORIGIN=\n`))).toBe('');
    const games = await envDir(`${app}VITE_GAMES_CDN_ORIGIN=https://games.example.test\n`);
    expect(readGamesCdnOrigin(games)).toBe('https://games.example.test');
    for (const value of ['https://app.example.test', 'http://games.example.test', 'https://games.example.test/g/']) {
      const bad = await envDir(`${app}VITE_GAMES_CDN_ORIGIN=${value}\n`);
      expect(() => readGamesCdnOrigin(bad)).toThrow('VITE_GAMES_CDN_ORIGIN');
    }
  });
});

describe('public site origin', () => {
  it('is optional, is a bare https origin, and reaches the app build', async () => {
    expect(readSiteOrigin(await envDir(''))).toBe('');
    expect(readSiteOrigin(await envDir('VITE_SITE_ORIGIN=https://site.example.test/\n'))).toBe(
      'https://site.example.test',
    );
    const bad = await envDir('VITE_SITE_ORIGIN=https://site.example.test/agent\n');
    expect(() => readSiteOrigin(bad)).toThrow('VITE_SITE_ORIGIN');
    const script = readFileSync(fileURLToPath(new URL('../tools/deploy.sh', import.meta.url)), 'utf8');
    expect(script).toContain('SITE_ORIGIN="$(node "$ROOT/apps/web/tools/games-origin.mjs" --site-origin)"');
    expect(script).toContain('VITE_SITE_ORIGIN="$SITE_ORIGIN"');
  });
});

describe('public app origin', () => {
  it('reads the custom domain from web.env and rejects missing or unsafe values', async () => {
    expect(readPublicAppOrigin(await envDir('OGM_PUBLIC_APP_ORIGIN=https://makeopen.games/\n'))).toBe(
      'https://makeopen.games',
    );
    expect(() => readPublicAppOrigin('/nonexistent')).toThrow(/web\.env is missing/);
    for (const value of ['http://makeopen.games', 'https://makeopen.games/app']) {
      const dir = await envDir(`OGM_PUBLIC_APP_ORIGIN=${value}\n`);
      expect(() => readPublicAppOrigin(dir)).toThrow(/https origin/);
    }
  });
});

// 2026-11-23: the app also answered on the bare domain, which the games host's frame-ancestors did not list, so every
// game showed Try again on a phone (#1297). The web deploy config names the one app origin; aliases redirect to it.
describe('app domains', () => {
  const web = 'OGM_PUBLIC_APP_ORIGIN=https://app.example\n';

  it('refuses a public app origin the games host, API or rooms would not trust', async () => {
    const framed = await envDir(
      web,
      undefined,
      undefined,
      'OGM_APP_ORIGIN="https://old.example https://app.example/"\n',
    );
    expect(readPublicAppOrigin(framed)).toBe('https://app.example');

    for (const [rooms, api, games, file] of [
      [undefined, undefined, 'OGM_APP_ORIGIN=https://old.example\n', 'games.env'],
      [undefined, 'OGM_APP_ORIGIN=https://old.example\n', undefined, 'api.env'],
      ['OGM_APP_ORIGIN=https://old.example\n', undefined, undefined, 'rooms.env'],
      // A unit file that names no app trusts none: blank is not "nothing to check".
      [undefined, undefined, 'OGM_GAMES_PORT=10000\n', 'games.env'],
    ] as const) {
      const dir = await envDir(web, rooms, api, games);
      expect(() => readPublicAppOrigin(dir)).toThrow(new RegExp(`${file.replace('.', '\\.')} does not list`));
    }
  });

  it('reads alias origins and refuses unsafe ones or the public origin itself', async () => {
    expect(readAppAliasOrigins(await envDir(web))).toEqual([]);
    const aliases = `${web}OGM_APP_ALIAS_ORIGINS="https://bare.example https://www.bare.example/"\n`;
    expect(readAppAliasOrigins(await envDir(aliases))).toEqual(['https://bare.example', 'https://www.bare.example']);

    for (const [value, error] of [
      ['http://bare.example', /bare https origins/],
      ['https://bare.example/app', /bare https origins/],
      ['bare.example', /not a URL/],
      ['https://app.example', /lists OGM_PUBLIC_APP_ORIGIN itself/],
    ] as const) {
      const dir = await envDir(`${web}OGM_APP_ALIAS_ORIGINS=${value}\n`);
      expect(() => readAppAliasOrigins(dir)).toThrow(error);
    }
  });

  it('redirects every alias to the public app origin in the generated _redirects', async () => {
    const run = runCli(
      await envDir(
        `${web}OGM_API_PROXY_ORIGIN=https://api.example:8443\nVITE_ASSET_ORIGIN=https://api.example:8443\nOGM_APP_ALIAS_ORIGINS=https://bare.example\n`,
        undefined,
        undefined,
        'OGM_APP_ORIGIN=https://app.example\n',
      ),
      'redirects.mjs',
    );
    expect([run.status, run.stderr]).toEqual([0, '']);
    expect(run.stdout.split('\n').slice(0, 2)).toEqual([
      'https://ogm2000.netlify.app/*  https://app.example/:splat  301!',
      'https://bare.example/*  https://app.example/:splat  301!',
    ]);
  });
});

describe('private game chat', () => {
  it('is off unless web.env opts the host in', async () => {
    expect(readPrivateGameConversation(await envDir())).toBe(false);
    expect(readPrivateGameConversation(await envDir(''))).toBe(false);
    expect(readPrivateGameConversation(await envDir('VITE_PRIVATE_GAME_CONVERSATION=0\n'))).toBe(false);
    expect(readPrivateGameConversation(await envDir('VITE_PRIVATE_GAME_CONVERSATION=1\n'))).toBe(true);
    const typo = await envDir('VITE_PRIVATE_GAME_CONVERSATION=yes\n');
    expect(() => readPrivateGameConversation(typo)).toThrow('expected 1 or 0');
  });

  it('is read the same way for the public site and the preview, so the preview shows what people get (#3781)', () => {
    const script = readFileSync(fileURLToPath(new URL('../tools/deploy.sh', import.meta.url)), 'utf8');
    const read =
      'PRIVATE_GAME_CONVERSATION="$(node "$ROOT/apps/web/tools/games-origin.mjs" --private-game-conversation)"';
    // Column 0: outside every condition, so no build mode can skip it or hard-code another value.
    expect(script.split('\n').filter((line) => /^\s*PRIVATE_GAME_CONVERSATION=/u.test(line))).toEqual([read]);
    expect(script.indexOf(read)).toBeLessThan(script.indexOf('if timed web-build'));
    expect(script).toContain('VITE_PRIVATE_GAME_CONVERSATION="$PRIVATE_GAME_CONVERSATION"');
  });

  it('stops a public build with the chat off, and only the preview goes on without it (#3781)', async () => {
    const script = readFileSync(fileURLToPath(new URL('../tools/deploy.sh', import.meta.url)), 'utf8');
    // The script's own lines from the setting to the build, with a stand-in for the publish record.
    const section = script.slice(script.indexOf('\nWEB_PREVIEW=0\n'), script.indexOf('\nif timed web-build '));
    const run = async (mode: Record<string, string>, webEnv: string) => {
      const env = {
        PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
        ROOT: fileURLToPath(new URL('../../..', import.meta.url)),
        OGM_ENV_DIR: await envDir(webEnv),
        VITE_WEB_PREVIEW: '1',
        ...mode,
      };
      const lines = `set -euo pipefail; record_check() { echo "$1 $2"; }; ${section}\necho build`;
      const { status, stdout } = spawnSync('bash', ['-c', lines], { encoding: 'utf8', env });
      return [status, stdout];
    };
    const stopped = [1, 'game chat failed\n'];
    for (const [mode, withoutChat] of [
      [{ STAGE_DIR: '', WORKER: 'false' }, stopped], // Netlify
      [{ STAGE_DIR: '/unused', WORKER: 'true' }, stopped], // Cloudflare
      [{ STAGE_DIR: '/unused', WORKER: 'false' }, [0, 'build\n']], // the preview
    ] as const) {
      expect(await run(mode, '')).toEqual(withoutChat);
      expect(await run(mode, 'VITE_PRIVATE_GAME_CONVERSATION=0\n')).toEqual(withoutChat);
      expect(await run(mode, 'VITE_PRIVATE_GAME_CONVERSATION=1\n')).toEqual([
        0,
        'game chat: answers in the chat\nbuild\n',
      ]);
    }
  });
});
