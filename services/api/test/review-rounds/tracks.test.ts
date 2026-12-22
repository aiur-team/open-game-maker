import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';
import { listTracks, readTrack, reviewCheckout } from '../../src/review-rounds/tracks.js';

it('reads the track definition at the submitted commit, not a later checkout edit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-track-test-'));
  try {
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args], {
        encoding: 'utf8',
      }).trim();
    git('init', '-q');
    mkdirSync(join(root, 'games', 'sample', 'review', 'tracks'), { recursive: true });
    const file = join(root, 'games', 'sample', 'review', 'tracks', 'art.json');
    writeFileSync(
      file,
      JSON.stringify({ id: 'art', category: 'art', phases: [{ id: 'concept', ticket: '42', template: 'asset-pack' }] }),
    );
    git('add', 'games');
    git('commit', '-qm', 'track');
    const sha = git('rev-parse', 'HEAD');
    writeFileSync(file, '{}');
    expect((await readTrack(root, 'games/sample', sha, 'art')).phases[0]?.ticket).toBe('42');
    await expect(readTrack(root, '../other', sha, 'art')).rejects.toThrow('invalid_track_reference');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('fetches a pushed review track absent from the daemon checkout', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-track-fetch-'));
  try {
    const remote = join(root, 'remote.git');
    const worker = join(root, 'worker');
    const daemon = join(root, 'daemon');
    execFileSync('git', ['init', '--bare', '-q', remote]);
    execFileSync('git', ['clone', '-q', remote, worker]);
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', worker, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args], {
        encoding: 'utf8',
      }).trim();
    writeFileSync(join(worker, 'README'), 'initial');
    git('add', 'README');
    git('commit', '-qm', 'initial');
    execFileSync('git', ['--git-dir', remote, 'fetch', '-q', worker, 'HEAD:refs/heads/main']);
    execFileSync('git', ['--git-dir', remote, 'symbolic-ref', 'HEAD', 'refs/heads/main']);
    execFileSync('git', ['clone', '-q', remote, daemon]);
    mkdirSync(join(worker, 'games/sample/review/tracks'), { recursive: true });
    writeFileSync(
      join(worker, 'games/sample/review/tracks/art.json'),
      JSON.stringify({ id: 'art', category: 'art', phases: [{ id: 'mock', ticket: '42', template: 'mock' }] }),
    );
    git('add', 'games');
    git('commit', '-qm', 'track');
    const sha = git('rev-parse', 'HEAD');
    execFileSync('git', ['--git-dir', remote, 'fetch', '-q', worker, 'HEAD:refs/heads/review-42']);
    expect((await readTrack(daemon, 'games/sample', sha, 'art')).phases[0]?.id).toBe('mock');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('finds the ticket checkout under a fleet daemon directory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-track-workspace-'));
  try {
    const workspace = join(root, 'workspaces', 'owner', 'repo', '42');
    mkdirSync(workspace, { recursive: true });
    execFileSync('git', ['init', '-q', workspace]);
    expect(await reviewCheckout(root, '42', 'owner/repo')).toBe(workspace);
    await expect(reviewCheckout(root, '../other', 'owner/repo')).rejects.toThrow('invalid_ticket');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("reads a standalone game's tracks from its repository root", async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-track-root-'));
  try {
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args], {
        encoding: 'utf8',
      }).trim();
    git('init', '-q');
    mkdirSync(join(root, 'review', 'tracks'), { recursive: true });
    writeFileSync(
      join(root, 'review', 'tracks', 'art.json'),
      JSON.stringify({ id: 'art', category: 'art', phases: [{ id: 'concept', ticket: '7', template: 'asset-pack' }] }),
    );
    git('add', 'review');
    git('commit', '-qm', 'track');
    const sha = git('rev-parse', 'HEAD');
    expect((await readTrack(root, '', sha, 'art')).phases[0]?.ticket).toBe('7');
    expect((await listTracks(root, '')).map((track) => track.id)).toEqual(['art']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The review loop asks for the same commit's tracks every few seconds; each git call forks the whole API process.
it('answers a repeat read of a commit without running git again', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-track-cache-'));
  try {
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args], {
        encoding: 'utf8',
      }).trim();
    git('init', '-q');
    mkdirSync(join(root, 'games', 'sample', 'review', 'tracks'), { recursive: true });
    writeFileSync(
      join(root, 'games', 'sample', 'review', 'tracks', 'art.json'),
      JSON.stringify({ id: 'art', category: 'art', phases: [{ id: 'mock', ticket: '42', template: 'mock' }] }),
    );
    git('add', 'games');
    git('commit', '-qm', 'track');
    const sha = git('rev-parse', 'HEAD');
    const first = await listTracks(root, 'games/sample', sha);
    first[0]!.phases.length = 0;
    rmSync(join(root, '.git'), { recursive: true, force: true });
    expect((await listTracks(root, 'games/sample', sha))[0]?.phases[0]?.id).toBe('mock');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('distinguishes a missing fleet ticket checkout from an invalid existing one', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-track-absent-'));
  try {
    const workspace = join(root, 'workspaces', 'owner', 'repo', '42');
    mkdirSync(join(root, 'workspaces', 'owner', 'repo'), { recursive: true });
    await expect(reviewCheckout(root, '42', 'owner/repo', { managedFleet: true })).rejects.toThrow(
      'review_checkout_missing',
    );
    mkdirSync(workspace);
    const error = await reviewCheckout(root, '42', 'owner/repo').catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toBe('review_checkout_missing');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('distinguishes an invalid nested checkout from a managed fleet inside a checkout', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-track-parent-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    const nested = join(root, 'nested');
    mkdirSync(nested);
    const error = await reviewCheckout(nested, '42', 'owner/repo').catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toBe('review_checkout_missing');
    await expect(reviewCheckout(nested, '42', 'owner/repo', { managedFleet: true })).rejects.toThrow(
      'review_checkout_missing',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
