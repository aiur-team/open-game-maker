import type { HostApi, ScoreboardDef, ScoreEntryInput, ScoreRow, ScoreScope, ScoreSubmitResult } from '@ogm/contracts';

export type { ScoreboardDef, ScoreEntryInput, ScoreRow, ScoreScope, ScoreSubmitResult } from '@ogm/contracts';

type TopOptions = { limit?: number; scope?: ScoreScope };

export interface ScoresApi {
  submit(board: string, entry: ScoreEntryInput): Promise<ScoreSubmitResult>;
  best(board: string, scope?: ScoreScope): Promise<ScoreRow | null>;
  top(board: string, options?: TopOptions | number): Promise<ScoreRow[]>;
}

export function createScores(
  host: Pick<HostApi, 'capabilities' | 'scores'>,
  options: { boards?: readonly ScoreboardDef[]; toast?(message: string): void } = {},
): ScoresApi {
  const local = new Map<string, ScoreRow[]>();
  let sequence = 0;

  function boardDefinition(board: string): ScoreboardDef | undefined {
    if (!/^[a-z][a-z0-9_-]{0,63}$/u.test(board)) throw new RangeError('invalid scoreboard key');
    const definition = options.boards?.find((candidate) => candidate.key === board);
    if (options.boards && !definition) throw new Error(`unknown scoreboard: ${board}`);
    return definition;
  }

  function hosted() {
    return host.capabilities.has('host.scores') ? host.scores : undefined;
  }

  return {
    submit(board, entry) {
      if (!Number.isSafeInteger(entry.value) || entry.value < 0) {
        throw new RangeError('score value must be a nonnegative safe integer');
      }
      const definition = boardDefinition(board);
      const api = hosted();
      if (api) return api.submit(board, entry);

      const rows = local.get(board) ?? [];
      const row: ScoreRow = { value: entry.value, player: entry.player ?? 'Player', mine: true };
      rows.push(row);
      rows.sort((left, right) => (definition?.order === 'asc' ? left.value - right.value : right.value - left.value));
      local.set(board, rows);
      const rank = rows.indexOf(row) + 1;
      options.toast?.('(test)');
      return Promise.resolve({ id: `local_${++sequence}`, status: 'test', personalBest: rank === 1, rank });
    },
    best(board, scope) {
      boardDefinition(board);
      return hosted()?.best(board, scope) ?? Promise.resolve(local.get(board)?.[0] ?? null);
    },
    top(board, topOptions) {
      boardDefinition(board);
      const { limit = 20, scope } = typeof topOptions === 'number' ? { limit: topOptions } : (topOptions ?? {});
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        throw new RangeError('score limit must be an integer between 1 and 50');
      }
      return hosted()?.top(board, { limit, scope }) ?? Promise.resolve(local.get(board)?.slice(0, limit) ?? []);
    },
  };
}
