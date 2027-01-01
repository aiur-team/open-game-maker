import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { GlassButton, GlassRow } from '../../components/glass/Glass';
import { gameAccessKey } from '../../features/game-menu/family/game-access';
import { adminRequest } from './api';
import { ConfirmDialog } from './ConfirmDialog';

export const earlyAccessQueryKey = (gameId: string) => ['admin', 'early-access', gameId] as const;
const earlyAccessPath = (gameId: string) => `/admin/games/${encodeURIComponent(gameId)}/early-access`;

export type EarlyAccessTester = { gameId: string; userId: string; label: string };

export function EarlyAccessTesters({
  gameId,
  accounts,
  disabled,
  onRemove,
}: {
  gameId: string;
  accounts: ReadonlyMap<string, string>;
  disabled: boolean;
  onRemove(tester: EarlyAccessTester): void;
}) {
  const testers = useQuery({
    queryKey: earlyAccessQueryKey(gameId),
    queryFn: () => adminRequest<{ userIds: string[] }>(earlyAccessPath(gameId)),
    retry: false,
  });

  if (testers.isPending) return <p role="status">Loading early-access testers…</p>;
  if (testers.isError) {
    return (
      <div role="alert">
        <p>Couldn’t load early-access testers.</p>
        <GlassButton size="sm" disabled={testers.isFetching || disabled} onClick={() => void testers.refetch()}>
          Retry
        </GlassButton>
      </div>
    );
  }
  if (testers.data.userIds.length === 0) return <p role="status">No early-access testers yet.</p>;

  return (
    <div role="list" aria-label="Early-access testers">
      {testers.data.userIds.map((userId) => {
        const label = accounts.get(userId) ?? userId;
        return (
          <GlassRow key={userId} role="listitem">
            <span>{label}</span>
            <GlassButton
              size="sm"
              disabled={disabled}
              aria-label={`Remove early access for ${label}`}
              onClick={() => onRemove({ gameId, userId, label })}
            >
              Remove
            </GlassButton>
          </GlassRow>
        );
      })}
    </div>
  );
}

export function RemoveEarlyAccessTesterDialog({ tester, onClose }: { tester: EarlyAccessTester; onClose(): void }) {
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () =>
      adminRequest(`${earlyAccessPath(tester.gameId)}/${encodeURIComponent(tester.userId)}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: earlyAccessQueryKey(tester.gameId), refetchType: 'all' }),
        client.invalidateQueries({ queryKey: gameAccessKey(tester.gameId) }),
      ]);
      onClose();
    },
  });

  return (
    <ConfirmDialog
      title="Remove early access?"
      confirmLabel="Remove access"
      busy={remove.isPending}
      error={remove.isError ? 'Couldn’t remove early access. Try again.' : undefined}
      onCancel={onClose}
      onConfirm={() => {
        if (!remove.isPending) remove.mutate();
      }}
    >
      <p>{tester.label}</p>
    </ConfirmDialog>
  );
}
