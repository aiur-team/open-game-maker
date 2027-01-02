import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { UI_LIBRARY_PREVIEW_LOCK_FILE } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

describe('gm preview', () => {
  const cases = [
    ['scoped', true, true],
    ['daemon', true, true],
    ['daemon', false, false],
    ['daemon', false, true],
  ] as const;
  it.each(cases)(
    'uploads with %s credentials (gallery: %s, proof: %s)',
    async (credential, gallery, proof) => {
      const root = tempDir('gm-preview-');
      const game = join(root, 'games', 'blobs');
      const bin = join(root, 'bin');
      mkdirSync(join(game, 'design'), { recursive: true });
      mkdirSync(bin);
      const git = (...args: string[]) =>
        execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args], {
          encoding: 'utf8',
        }).trim();
      git('init', '-q', '-b', 'aiur/42-preview');
      writeFileSync(join(game, 'package.json'), JSON.stringify({ scripts: { build: 'custom' } }));
      writeFileSync(join(root, 'package.json'), '{}');
      writeFileSync(join(game, 'manifest.json'), '{"sourceOnly":true,"uiLibrary":"ui-library/stale.html"}');
      writeFileSync(
        join(game, 'assets.lock.json'),
        JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [] }),
      );
      writeFileSync(join(game, 'design', 'design.json'), '{"base":true}');
      git('add', 'games');
      git('commit', '-qm', 'fixture');
      const sha = git('rev-parse', 'HEAD');
      writeFileSync(join(game, 'current.txt'), 'uncommitted workspace');
      mkdirSync(join(root, '.gm', 'context'), { recursive: true });
      writeFileSync(
        join(bin, 'pnpm'),
        `#!/bin/sh\nset -eu\ntest "$*" = 'run build --base=./ --mode=published'\ntest -z "\${OGM_HOOK_SECRET_FILE:-}"\nmkdir -p dist/design\ncp current.txt dist/index.html\necho '${gallery ? '{"uiLibrary":"ui-library/index.html"}' : '{}'}' > dist/manifest.json\necho '{"folded":true}' > dist/design/design.json\necho '{}' > dist/credits.json\n${gallery ? `echo '{"runtime":true}' > dist/assets.lock.json\n` : ''}${
          proof ? 'mkdir -p dist/ui-library\ncp assets.lock.json dist/ui-library/.ogm-assets.lock.json\n' : ''
        }`,
      );
      chmodSync(join(bin, 'pnpm'), 0o755);
      const received: { path?: string; auth?: string; sha?: string; branch?: string; body?: Buffer } = {};
      const server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          received.path = req.url;
          received.auth = req.headers.authorization;
          received.sha = req.headers['x-gm-sha'] as string;
          received.branch = req.headers['x-gm-branch'] as string;
          received.body = Buffer.concat(chunks);
          res.writeHead(201, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ gameId: 'g_game', buildId: 'preview-123', accessId: 'pv-secret' }));
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      let relay: ReturnType<typeof setInterval> | undefined;
      try {
        const port = (server.address() as AddressInfo).port;
        const url = `http://127.0.0.1:${port}`;
        const secretFile = join(root, 'hook-secret');
        if (credential === 'scoped') {
          writeFileSync(join(root, '.gm', 'context', 'preview.json'), JSON.stringify({ token: 'scoped-token' }));
        } else {
          writeFileSync(secretFile, 'daemon-secret');
        }
        if (credential === 'scoped') {
          relay = setInterval(() => {
            const dir = join(root, '.gm', 'preview');
            if (!existsSync(dir)) return;
            const file = readdirSync(dir).find((name) => name.endsWith('.json'));
            if (!file) return;
            const path = join(dir, file);
            expect(statSync(dir).mode & 0o777).toBe(0o700);
            expect(statSync(path).mode & 0o777).toBe(0o600);
            expect(statSync(join(dir, file.replace(/\.json$/, '.tgz'))).mode & 0o777).toBe(0o600);
            const request = JSON.parse(readFileSync(path, 'utf8')) as {
              state: string;
              token: string;
              sha: string;
              branch: string;
            };
            if (request.state !== 'pending') return;
            received.path = '/internal/games/blobs/previews/42';
            received.auth = `Bearer ${request.token}`;
            received.sha = request.sha;
            received.branch = request.branch;
            received.body = readFileSync(join(dir, file.replace(/\.json$/, '.tgz')));
            writeFileSync(
              join(dir, file.replace(/\.json$/, '.response')),
              JSON.stringify({ state: 'done', gameId: 'g_game', buildId: 'preview-123' }),
            );
          }, 20);
        }
        const result = await gm(['preview', '--branch', 'branch-a', '--json'], {
          cwd: game,
          env: {
            PATH: `${bin}:${process.env.PATH ?? ''}`,
            ...(credential === 'daemon' ? { OGM_INTERNAL_URL: url, OGM_HOOK_SECRET_FILE: secretFile } : {}),
          },
        });
        expect(result.code, result.err.join('\n')).toBe(0);
        expect(JSON.stringify(result)).not.toContain('pv-secret');
        expect(received).toMatchObject({
          path: '/internal/games/blobs/previews/42',
          auth: `Bearer ${credential === 'scoped' ? 'scoped-token' : 'daemon-secret'}`,
          sha,
          branch: 'branch-a',
        });
        const archive = join(root, 'received.tgz');
        writeFileSync(archive, received.body!);
        expect(execFileSync('tar', ['-xOzf', archive, './index.html'], { encoding: 'utf8' })).toBe(
          'uncommitted workspace',
        );
        const entries = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split('\n');
        expect(entries.includes('./assets.lock.json')).toBe(gallery);
        expect(entries.includes(`./${UI_LIBRARY_PREVIEW_LOCK_FILE}`)).toBe(gallery);
        if (gallery) {
          expect(
            JSON.parse(execFileSync('tar', ['-xOzf', archive, './assets.lock.json'], { encoding: 'utf8' })),
          ).toEqual({
            runtime: true,
          });
          expect(
            JSON.parse(
              execFileSync('tar', ['-xOzf', archive, `./${UI_LIBRARY_PREVIEW_LOCK_FILE}`], { encoding: 'utf8' }),
            ),
          ).toEqual({ version: 1, family: 'any', pov: 'side', assets: [] });
        }
        expect(JSON.parse(execFileSync('tar', ['-xOzf', archive, './manifest.json'], { encoding: 'utf8' }))).toEqual({
          sourceOnly: true,
          ...(gallery ? { uiLibrary: 'ui-library/index.html' } : {}),
        });
        expect(
          JSON.parse(execFileSync('tar', ['-xOzf', archive, './design/design.json'], { encoding: 'utf8' })),
        ).toEqual({ folded: true });
        expect(readFileSync(join(game, 'current.txt'), 'utf8')).toBe('uncommitted workspace');
      } finally {
        if (relay) clearInterval(relay);
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
    120_000,
  );
});
