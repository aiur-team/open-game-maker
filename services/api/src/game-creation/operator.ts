import type { AppDeps } from '../app/types.js';
import type { OperatorReason } from '../games/provision-failure.js';

const WAITS_ON: Record<OperatorReason, string> = {
  login: 'the commit service sign-in was refused',
  quota: 'GitHub rate limited the create',
  permission: 'the GitHub App lacks permission on the game repository',
  refused: 'the commit service refused the create',
  config: 'game creation is not configured on this host',
};

/*
 * A creation stopped by something only an operator can clear tells the Executor once per game and reason; the game
 * stays resumable, so the owner (or the operator) continues it after the fix. Best effort: the log line remains when
 * aiur is unreachable.
 */
export async function notifyCreationOperator(deps: AppDeps, gameId: string, reason: OperatorReason): Promise<void> {
  deps.log({ event: 'game-create-needs-operator', gameId, reason });
  const client = deps.registry.coreAiurClient;
  if (!client) return;
  try {
    await client.sendExecutorThreadMessage(
      {
        text: `New game ${gameId} stopped during setup: ${WAITS_ON[reason]}. It stays resumable: after the fix the owner taps its "Setup failed" tile, or POST /api/v1/games/${gameId}/resume as the owner.`,
        client_request_id: `game-create:${gameId}:${reason}`,
      },
      AbortSignal.timeout(10_000),
    );
  } catch (error) {
    deps.log({ event: 'game-create-operator-notify-failed', gameId, error: (error as Error).name });
  }
}
