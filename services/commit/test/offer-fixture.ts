import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { CommitOp } from '@ogm/contracts';

import { offerCarrier } from '../src/offer-carrier.js';
import { executeOperation } from '../src/ops/registry.js';
import { changeFixture } from './change-fixture.js';

type BringOffer = Extract<CommitOp, { kind: 'bring_offer' }>;
export const OFFER = 'offer/offer_01KDTRY';
export const VERSION = 'branch/b_01KDTRY';
export const design = (gravity: number) => ({ schemaVersion: 1, globals: { gravity }, entities: {} });
export const text = (gravity: number) => `${JSON.stringify(design(gravity), null, 2)}\n`;
export const WELL = 'scenes/well.scene.json';

/** An original (`harbour`) and a copy of it, each a real git repository, with git itself between them. */
export function offerWorld({
  related = true,
  noted,
  files = {},
}: {
  related?: boolean;
  /** The copy came without the original's history: its first commit names this commit, or the original's last one. */
  noted?: (released: string) => string;
  files?: Record<string, string>;
} = {}) {
  const fixture = changeFixture();
  const { own: original, shared: copy, games } = fixture;
  const released = original.commit({
    'design/design.json': text(9),
    [WELL]: '{"rev":1}\n',
    'saves/slot.json': '{}\n',
    ...files,
  });
  games.g_copy = { owner: 'studio', name: 'games', visibility: 'private', path: '', slug: 'copy' };
  if (noted) {
    copy.git(['fetch', '-q', original.directory, 'main']);
    copy.git(['checkout', '-q', '--orphan', 'alone', 'FETCH_HEAD']);
    copy.git(['rm', '-rq', '--cached', 'saves']);
    copy.git([
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      `fork: copy\n\nForked-From: ${noted(released)}\nGame-Id: g_copy`,
    ]);
    copy.git(['branch', '-qM', 'main']);
    copy.git(['clean', '-fdq']);
    /* Then it holds nothing of the original but the files, as after a real copy. */
    rmSync(join(copy.directory, '.git/FETCH_HEAD'));
    copy.git(['reflog', 'expire', '--expire=now', '--all']);
    copy.git(['gc', '-q', '--prune=now']);
  } else if (related) {
    copy.git(['fetch', '-q', original.directory, 'main']);
    copy.git(['reset', '-q', '--hard', 'FETCH_HEAD']);
  } else copy.commit({ 'design/design.json': text(9) });
  const offers = offerCarrier({
    token: async () => 'secret-token',
    url: ({ name }) => (name === 'harbour' ? original : copy).directory,
    temporary: () => mkdtempSync(join(tmpdir(), 'ogm-offer-test-')),
  });
  const run = (op: CommitOp) => executeOperation(op, { ...fixture.context, offers });
  const names = { gameId: 'g_harbour', copyId: 'g_copy', offer: OFFER };
  const bring = (gravity: number, more: Partial<BringOffer> = {}) =>
    run({ kind: 'bring_offer', ...names, design: JSON.stringify(design(gravity)), ...more });
  const digests = new Map<string, string>();
  const brought = async (...args: Parameters<typeof bring>) => {
    const result = await bring(...args);
    if (!result.ok) throw new Error(JSON.stringify(result));
    digests.set(result.sha, result.contents!.digest!);
    return result.sha;
  };
  const compare = (sha: string, digest = digests.get(sha)!) =>
    run({ kind: 'compare_offer', ...names, sha, digest, from: original.branch('main') });
  const take = async (sha: string, branch = 'branch/b_01KDTAKEN') => {
    const result = await run({
      ...{ kind: 'save_version', gameId: 'g_harbour', branch, from: original.branch('main') },
      ...{ design: JSON.stringify(design(4)), taken: { sha, keep: [] } },
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result.sha;
  };
  const land = async (sha: string) => {
    const result = await run({ kind: 'land_offer', gameId: 'g_harbour', sha });
    if (!result.ok) throw new Error(JSON.stringify(result));
    original.git(['reset', '-q', '--hard']);
    return result.sha;
  };
  const refs = (directory: string) =>
    execFileSync('git', ['-C', directory, 'for-each-ref', '--format=%(refname)'], { encoding: 'utf8' })
      .trim()
      .split('\n');
  const drop = () => run({ kind: 'drop_offer', ...names });
  return { ...fixture, offers, original, copy, released, run, bring, brought, compare, take, land, refs, drop };
}
