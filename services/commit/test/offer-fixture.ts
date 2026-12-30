import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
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
export function offerWorld({ related = true, files = {} }: { related?: boolean; files?: Record<string, string> } = {}) {
  const fixture = changeFixture();
  const { own: original, shared: copy, games } = fixture;
  original.commit({ 'design/design.json': text(9), [WELL]: '{"rev":1}\n', 'saves/slot.json': '{}\n', ...files });
  games.g_copy = { owner: 'studio', name: 'games', visibility: 'private', path: '', slug: 'copy' };
  if (related) {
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
  const brought = async (...args: Parameters<typeof bring>) => {
    const result = await bring(...args);
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result.sha;
  };
  const refs = (directory: string) =>
    execFileSync('git', ['-C', directory, 'for-each-ref', '--format=%(refname)'], { encoding: 'utf8' })
      .trim()
      .split('\n');
  return { ...fixture, original, copy, run, bring, brought, refs, drop: () => run({ kind: 'drop_offer', ...names }) };
}
