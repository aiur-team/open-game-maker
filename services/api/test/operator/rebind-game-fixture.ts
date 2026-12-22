import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RepositoryRebindResultSchema, type RepositoryRebindPlan } from '@ogm/contracts';
import { afterEach, expect } from 'vitest';

import { ensureMainBranch } from '../../src/design/store.js';
import { seededApp, X } from '../admin-fixture.js';
import { manifest } from '../builds/fixtures.js';
import { INTERNAL_TOKEN } from '../helpers.js';

export const slug = 'moving-game';
export const endpoint = `/internal/operator/games/${slug}`;
export const internal = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };
export const now = '2026-12-11T00:00:00Z';
const roots: string[] = [];

export async function previewedDaemon(response: Response) {
  expect(response.status).toBe(200);
  const { daemonKey, daemon } = RepositoryRebindResultSchema.parse(await response.json());
  return { daemonKey, daemon };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

export async function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ogm-rebind-')));
  roots.push(root);
  const sourceRepo = { owner: 'example', name: 'open-games', path: `games/${slug}` };
  const targetRepo = { owner: 'example', name: 'standalone', path: '' };
  function checkout(name: string, path: string, repo: string) {
    const directory = join(root, name);
    mkdirSync(join(directory, path), { recursive: true });
    writeFileSync(join(directory, path, 'gm.manifest.json'), JSON.stringify({ ...manifest(), id: slug }));
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-C', directory, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', ...args],
        { encoding: 'utf8' },
      ).trim();
    git('init', '-q', '-b', 'main');
    git('remote', 'add', 'origin', `https://github.com/example/${repo}.git`);
    git('add', '.');
    git('commit', '-qm', 'Fixture game');
    return { directory, git, sha: git('rev-parse', 'HEAD') };
  }
  const source = checkout('source', sourceRepo.path, sourceRepo.name);
  const target = checkout('target', targetRepo.path, targetRepo.name);
  const { app, deps } = await seededApp();
  const sourceDaemon = { port: 4101, checkoutPath: source.directory };
  const register = async (gameSlug: string) => {
    const response = await app.request('/internal/operator/games', {
      method: 'POST',
      headers: internal,
      body: JSON.stringify({
        slug: gameSlug,
        title: 'Moving Game',
        repo: { ...sourceRepo, path: `games/${gameSlug}` },
        daemon: sourceDaemon,
        ownerId: X.owner.userId,
        repoVisibility: 'public',
        visibility: 'listed',
      }),
    });
    expect(response.status).toBe(201);
    return (await response.json()) as { id: string };
  };
  // The game being moved owns the daemon row. The other game must retain that exact row and port.
  const { id } = await register(slug);
  const { id: neighbour } = await register('another-game');
  ensureMainBranch(deps.sqlite, id, { now: new Date(now) });
  const facts = async () =>
    (await (await app.request(endpoint, { headers: internal })).json()) as {
      game: { id: string; repo: typeof sourceRepo; repoVisibility: 'public' | 'private' };
      daemon: { port: number; checkoutPath: string; unit: string; envFile: string };
      branch: { id: string };
    };
  const current = await facts();
  const { checkoutPath, port, unit, envFile } = current.daemon;
  const plan: RepositoryRebindPlan = {
    gameId: id,
    expected: {
      repo: current.game.repo,
      repoVisibility: current.game.repoVisibility,
      daemon: { checkoutPath, port, unit, envFile },
    },
    target: { repo: targetRepo, repoVisibility: 'private', daemon: { port: 4201, checkoutPath: target.directory } },
  };
  const send = (payload: unknown, headers: Record<string, string> = internal) =>
    app.request(`${endpoint}/rebind`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  return { app, deps, root, source, target, facts, plan, send, id, neighbour, branchId: current.branch.id };
}
