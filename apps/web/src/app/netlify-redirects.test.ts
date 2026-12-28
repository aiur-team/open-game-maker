// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { RESERVED_GAME_SLUGS } from '@ogm/contracts/browser';

import { BYTE_ROUTES, checkRedirects, renderRedirects } from '../../tools/redirects.mjs';

describe('Netlify _redirects', () => {
  // #3305: Netlify proxies only /api and /auth, same-site, and refuses every asset-byte route before that proxy.
  it('proxies only /api and /auth and refuses every byte route ahead of them', () => {
    const rules = renderRedirects(
      'https://app.example.test',
      ['https://alias.example.test'],
      'https://api.example.test:8443',
    );
    expect(rules).toBe(
      'https://ogm2000.netlify.app/*  https://app.example.test/:splat  301!\n' +
        'https://alias.example.test/*  https://app.example.test/:splat  301!\n' +
        '/api/v1/artifacts/bytes/*  /404  404!\n' +
        '/api/v1/artifacts/live-bytes/*  /404  404!\n' +
        '/api/v1/artifacts/preview-bytes/*  /404  404!\n' +
        '/api/v1/artifacts/media/*  /404  404!\n' +
        '/api/v1/artifacts/blob/*  /404  404!\n' +
        '/blobs/sha256/*  /404  404!\n' +
        '/api/*  https://api.example.test:8443/api/:splat  200\n' +
        '/auth/*  https://api.example.test:8443/auth/:splat  200\n' +
        '/*  /index.html  200\n',
    );
    expect(checkRedirects(rules)).toBe(rules);
  });

  it('leaves a game’s short address to the app, whatever the game is called', () => {
    const rules = renderRedirects('https://app.example.test', [], 'https://api.example.test')
      .split('\n')
      .map((line) => line.split(/\s+/u))
      .filter(([from]) => from!.startsWith('/'));
    // Netlify's first matching rule wins, and its `/*` at the end also stands for nothing: `/blobs/*` takes `/blobs`.
    const target = (path: string) =>
      rules
        .find(([from]) => `${path}/`.startsWith(from!.replace(/\*$/u, '')))!
        .slice(1)
        .join(' ');
    // The first word of every rule is a name a later game could ask for, unless the API never hands it out.
    const names = rules.map(([from]) => from!.split('/')[1]!).filter((name) => !RESERVED_GAME_SLUGS.has(name));
    expect(names).toContain('blobs');
    for (const name of [...names.filter((name) => name !== '*'), 'a-later-game'])
      for (const path of [`/${name}`, `/${name}/play`, `/${name}/edit`, `/${name}/review/12`])
        expect(target(path), path).toBe('/index.html 200');
    expect(target('/blobs/sha256/0')).toBe('/404 404!');
  });

  it('refuses a _redirects file that would carry asset bytes or other paths through Netlify', () => {
    const api = 'https://api.example.test:8443';
    for (const [rules, error] of [
      // The 12-14 build: blobs proxied straight to the API.
      [`/blobs/sha256/*  ${api}/blobs/sha256/:splat  200\n/*  /index.html  200\n`, /proxies \/blobs\/sha256/],
      [`/api/*  ${api}/api/:splat  200\n/*  /index.html  200\n`, /must refuse \/api\/v1\/artifacts\/bytes/],
      [`/g/*  ${api}/api/v1/web-shell/g/:splat  200!\n`, /proxies \/g\/\*/],
      [
        `/api/v1/artifacts/media/*  /404  404\n${BYTE_ROUTES.filter((r) => !r.includes('media'))
          .map((r) => `${r}  /404  404!`)
          .join('\n')}\n`,
        /must refuse \/api\/v1\/artifacts\/media/,
      ],
    ] as const)
      expect(() => checkRedirects(rules)).toThrow(error);
  });
});
