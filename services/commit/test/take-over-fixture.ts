import type { CommitOp, CommitResult } from '@ogm/contracts';

import { design, offerWorld } from './offer-fixture.js';

type TakeOver = Extract<CommitOp, { kind: 'take_over' }>;
export const REF = 'offer/offer_over';
export const GAME = 'src/game.js';
/** A file of 20 lines, with some of them changed. */
export const lines = (...changed: [number, string][]) =>
  Array.from({ length: 20 }, (_, at) => changed.find(([line]) => line === at)?.[1] ?? `line ${at}`).join('\n') + '\n';

const noted = (released: string) => `g_harbour@${released}`;
/** A copy that takes over what its original released, each a real git repository. */
export function world(alone = false) {
  const fixture = offerWorld({ files: { [GAME]: lines() }, ...(alone ? { noted } : {}) });
  const { original, copy, run } = fixture;
  const ask = (more: Partial<TakeOver> = {}) =>
    run({ kind: 'take_over', gameId: 'g_copy', originalId: 'g_harbour', sha: original.branch('main'), ...more });
  const ok = (result: CommitResult) => {
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result;
  };
  const compare = ({ sha, contents }: { sha: string; contents?: { digest?: string | undefined } | undefined }) =>
    run({
      ...{ kind: 'compare_offer', gameId: 'g_copy', copyId: 'g_harbour', offer: REF, sha },
      ...{ digest: contents!.digest!, from: copy.branch('main') },
    });
  let versions = 0;
  /** The whole way into the copy's Main. */
  const merge = async (more: Partial<TakeOver> = {}, keep: string[] = [], gravity = 9) => {
    const brought = ok(await ask({ offer: REF, ...more }));
    const met = ok(await compare(brought)).comparison!;
    const version = ok(
      await run({
        ...{ kind: 'save_version', gameId: 'g_copy', branch: `branch/b_over${++versions}`, from: copy.branch('main') },
        ...{ design: JSON.stringify(design(gravity)), taken: { sha: brought.sha, keep } },
      }),
    ).sha;
    ok(await run({ kind: 'land_offer', gameId: 'g_copy', sha: version }));
    copy.git(['reset', '-q', '--hard']);
    return { sha: brought.sha, met };
  };
  return { ...fixture, ask, ok, compare, merge };
}
