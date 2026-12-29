import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GmContext } from '../src/command.js';
import { command, pickTarget } from '../src/commands/promote/index.js';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
const releases = [
  { version: '1.2.0', buildId: 'build_3', notes: 'three', manifestSha: null },
  { version: '1.1.0', buildId: 'build_2', notes: 'two', manifestSha: B },
  { version: '1.0.0', buildId: 'build_1', notes: 'one', manifestSha: A },
];

let envDir: string;
let history: { version: string; manifestSha: string; notes: string; key: string }[];
/** What the studio answers when it is asked to bring its live version to prod. */
let players: { state: string; version?: string; reason?: string };
let calls: { url: string; init: RequestInit }[];
const out: string[] = [];
const ctx = () =>
  ({
    json: false,
    out: (line: string) => out.push(line),
    err: () => {},
    env: { OGM_ENV_DIR: envDir },
  }) as unknown as GmContext;

// The studio's release list and prod's promotion endpoints, with prod's retry and rollback rules.
function fakeHosts(list = releases, missing = new Set<string>()) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (url === 'http://127.0.0.1:4999/internal/operator/games/blobs/promotion-releases')
      return Response.json({ gameId: 'g_1', releases: list });
    if (url.endsWith('/games/blobs/promote')) return Response.json({ gameId: 'g_1', players });
    if (url.endsWith('/promotions/promoted')) return Response.json({ recorded: true });
    const wanted =
      /^http:\/\/127\.0\.0\.1:4999\/internal\/operator\/games\/blobs\/promotion-bundle\?version=(.+)$/u.exec(url);
    if (wanted) return Response.json({ from: wanted[1] });
    if (url === 'https://prod.example.test/internal/promotions?gameId=g_1') return Response.json({ history });
    const body = JSON.parse(String(init.body)) as { manifestSha: string; idempotencyKey: string; version: string };
    if (missing.has(body.manifestSha))
      return Response.json({ error: 'manifest_not_verified', message: 'object_missing:x' }, { status: 409 });
    if (history[0]?.key === body.idempotencyKey) return Response.json({ changed: false, liveVersion: history[0] });
    history.unshift({ ...body, notes: '', key: body.idempotencyKey });
    return Response.json({ changed: true, liveVersion: history[0] }, { status: 201 });
  });
}

beforeEach(() => {
  envDir = mkdtempSync(join(tmpdir(), 'gm-promote-'));
  writeFileSync(
    join(envDir, 'api.env'),
    [
      'OGM_API_PORT=4999',
      'OGM_INTERNAL_TOKEN=internal-1',
      'OGM_PROD_API_URL=https://prod.example.test/',
      'OGM_PROMOTION_TOKEN=promotion-1',
    ].join('\n'),
  );
  history = [];
  players = { state: 'live', version: '1.2.0' };
  calls = [];
  out.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(envDir, { recursive: true, force: true });
});

describe('gm promote', () => {
  it('leaves the newest version to the studio, which promotes it by itself, and never sends it too', async () => {
    fakeHosts();
    expect(await command.run(ctx(), ['blobs'], { ticket: 12 })).toBe(0);
    expect(out.pop()).toBe('blobs: prod serves 1.2.0');
    expect(calls.map(({ url }) => url)).toEqual([
      'http://127.0.0.1:4999/internal/operator/games/blobs/promote',
      'http://127.0.0.1:4999/internal/operator/games/blobs/promotions/promoted',
    ]);
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ ticket: 12, version: '1.2.0' });
  });

  it('fails while players do not have the version, so that a script tries again', async () => {
    fakeHosts();
    players = { state: 'retrying', version: '1.1.0', reason: 'unreachable' };
    await expect(command.run(ctx(), ['blobs'], {})).rejects.toThrow('not promoted: prod does not answer');
    players = { state: 'here' };
    await expect(command.run(ctx(), ['blobs'], {})).rejects.toThrow(/do not go to prod/u);
  });

  it('promotes a named release, treats a retry as a no-op and rolls back', async () => {
    fakeHosts(releases.slice(1));
    expect(await command.run(ctx(), ['blobs'], { version: '1.1.0' })).toBe(0);
    const post = calls.find(({ init }) => init.method === 'POST')!;
    expect(post.url).toBe('https://prod.example.test/internal/promotions');
    expect(post.init.headers).toEqual({ authorization: 'Bearer promotion-1', 'content-type': 'application/json' });
    expect(JSON.parse(String(post.init.body))).toEqual({
      gameId: 'g_1',
      version: '1.1.0',
      manifestSha: B,
      notes: 'two',
      idempotencyKey: `g_1:1.1.0:${B}`,
      bundle: { from: '1.1.0' },
    });
    expect(out.pop()).toBe('blobs: prod now serves 1.1.0');

    expect(await command.run(ctx(), ['blobs'], { version: '1.1.0' })).toBe(0);
    expect(out.pop()).toBe('blobs: prod already served 1.1.0');
    expect(history).toHaveLength(1);

    expect(await command.run(ctx(), ['blobs'], { version: '1.0.0' })).toBe(0);
    calls = [];
    expect(await command.run(ctx(), ['blobs'], { rollback: true })).toBe(0);
    // Prod still has what came with that version.
    expect(calls.filter(({ url }) => url.includes('promotion-bundle'))).toEqual([]);
    expect(JSON.parse(String(calls.at(-1)!.init.body))).not.toHaveProperty('bundle');
    expect(history.map(({ version }) => version)).toEqual(['1.1.0', '1.0.0', '1.1.0']);
  });

  it('refuses a release the CDN has not verified, and reports a 409 from prod as a failure', async () => {
    fakeHosts(releases, new Set([A]));
    await expect(command.run(ctx(), ['blobs'], { version: '1.2.0' })).rejects.toThrow(
      /1\.2\.0 is not verified on the CDN/u,
    );
    await expect(command.run(ctx(), ['blobs'], { version: '1.0.0' })).rejects.toThrow(
      'prod: 409 manifest_not_verified: object_missing:x',
    );
    expect(history).toEqual([]);
  });

  it('records the promoted stage for a ticket on the studio', async () => {
    fakeHosts();
    expect(await command.run(ctx(), ['blobs'], { version: '1.1.0', ticket: 12 })).toBe(0);
    const stage = calls.at(-1)!;
    expect(stage.url).toBe('http://127.0.0.1:4999/internal/operator/games/blobs/promotions/promoted');
    expect(JSON.parse(String(stage.init.body))).toEqual({ ticket: 12, version: '1.1.0' });
  });

  it('names every missing setting', async () => {
    writeFileSync(join(envDir, 'api.env'), 'OGM_API_PORT=4999\n');
    await expect(command.run(ctx(), ['blobs'], {})).rejects.toThrow(
      'missing OGM_INTERNAL_TOKEN, OGM_PROD_API_URL, OGM_PROMOTION_TOKEN',
    );
  });
});

describe('pickTarget', () => {
  it('rolls back past a repeat of the live version and needs an earlier one', () => {
    const row = (manifestSha: string, version: string) => ({ version, manifestSha, manifestUrl: '', notes: '' });
    expect(pickTarget([], [row(A, '1'), row(A, '1'), row(C, '0')], { rollback: true }).version).toBe('0');
    // A saved setting: the same build, so the same manifest.
    expect(pickTarget([], [row(A, '2'), row(A, '1'), row(C, '0')], { rollback: true }).version).toBe('1');
    expect(() => pickTarget([], [row(A, '1')], { rollback: true })).toThrow(/nothing to roll back/u);
  });
});
