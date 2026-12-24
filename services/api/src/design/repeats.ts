import type { Branch, EditorCommand, Transaction } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';
import { canonical, reduce } from '@ogm/design-log';

import type { BaseDocSource } from './base-doc.js';
import { inverseCommandsForControls } from './inverse-commands.js';
import { effectiveTransactions } from './reapply.js';
import { readChain, readTransactions } from './store.js';

type Change = Pick<Transaction, 'baseRev' | 'commands' | 'leaseToken' | 'patches'>;

/** What takes the commands of a change back. It depends on the overrides that the design had before the change. */
export async function inverseCommandsAt(
  sqlite: Sqlite,
  source: BaseDocSource,
  { gameId, id: branchId, latestBuildId: buildId }: Branch,
  { baseRev, commands }: Pick<Change, 'baseRev' | 'commands'>,
): Promise<EditorCommand[] | undefined> {
  if (!buildId || !commands.length || commands.some(({ op }) => op === 'invoke')) return undefined;
  const baseDoc = await source.load(gameId, buildId);
  const chain = readChain(sqlite, branchId);
  chain.at(-1)!.branch.headRev = baseRev;
  return inverseCommandsForControls(
    commands,
    reduce({ gameId, branchId, buildId, baseDoc, txs: effectiveTransactions(chain) }),
  );
}

/**
 * The editor sends a change again when its answer got lost. If the change that followed its revision is this one, made
 * under the same lease, it gets that answer again and is not saved twice. A service has no lease, only the token 0.
 */
export async function answerAgain(sqlite: Sqlite, source: BaseDocSource, branch: Branch, change: Change) {
  const [saved] = readTransactions(sqlite, branch.id, change.baseRev, 1);
  const same = ({ baseRev, leaseToken, commands, patches }: Change) =>
    canonical({ baseRev, leaseToken, commands, patches });
  if (!saved || change.leaseToken === 0 || same(saved) !== same(change)) return undefined;
  const inverseCommands = await inverseCommandsAt(sqlite, source, branch, change);
  return { rev: saved.rev, ...(inverseCommands ? { inverseCommands } : {}) };
}
