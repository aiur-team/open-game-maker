import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useContext, useEffect, useRef, useState } from 'react';
import { GlassInput, GlassMenu, GlassMenuItem, GlassRow, GlassSelect } from '../../components/glass';
import { gameAccessKey } from '../../features/game-menu/family/game-access';
import { adminKeys, adminRequest, useAdminBudget } from '../admin/api';
import { ConfirmDialog } from '../admin/ConfirmDialog';
import {
  EarlyAccessTesters,
  earlyAccessQueryKey,
  RemoveEarlyAccessTesterDialog,
  type EarlyAccessTester,
} from '../admin/EarlyAccessTesters';
import { GameSpotlightActive } from './GameCell';
import type { GameSummary } from './types';
import { rememberModerationGame, type ModerationScope } from './useModerationDirectory';

type FlagReason = 'spam' | 'harmful' | 'other';
type Action =
  | { kind: 'delist' | 'relist' }
  | { kind: 'flag-abuse'; reason: FlagReason }
  | { kind: 'early-access'; email: string; tester?: EarlyAccessTester }
  | { kind: 'release-state'; releaseState: 'released' | 'coming_soon' };

const titles: Record<Exclude<Action['kind'], 'release-state'>, string> = {
  delist: 'Delist this game?',
  relist: 'Relist this game?',
  'flag-abuse': 'Flag this game?',
  'early-access': 'Grant early access?',
};

export function GameModerationActions({
  game,
  scope,
  publishedVersion,
}: {
  game: GameSummary;
  scope: ModerationScope;
  publishedVersion?: string | null;
}) {
  const queryClient = useQueryClient();
  const spotlightActive = useContext(GameSpotlightActive);
  const flagButton = useRef<HTMLButtonElement>(null);
  const completedListing = useRef(false);
  const [action, setAction] = useState<Action | null>(null);
  const comingSoon = game.releaseState === 'coming_soon';
  const listing = game.delistedAt ? 'relist' : 'delist';
  const budget = useAdminBudget(spotlightActive && action?.kind === 'early-access');
  const change = useMutation({
    mutationFn: (next: Action) => {
      const { kind } = next;
      const gamePath = `/games/${encodeURIComponent(game.id)}`;
      if (kind === 'release-state')
        return adminRequest<GameSummary>(gamePath, { method: 'PATCH', json: { releaseState: next.releaseState } });
      return adminRequest<GameSummary | undefined>(`/admin${gamePath}/${kind}`, {
        method: 'POST',
        ...(kind === 'early-access' ? { json: { email: next.email } } : {}),
        ...(kind === 'flag-abuse' ? { json: { reason: next.reason } } : {}),
      });
    },
    onSuccess: async (updated, { kind }) => {
      completedListing.current = kind === 'delist' || kind === 'relist';
      const refreshes: Promise<void>[] = [];
      if (kind === 'early-access' || kind === 'release-state') {
        refreshes.push(queryClient.invalidateQueries({ queryKey: gameAccessKey(game.id) }));
      }
      if (kind === 'early-access') {
        refreshes.push(queryClient.invalidateQueries({ queryKey: earlyAccessQueryKey(game.id) }));
      }
      if (kind === 'delist' || kind === 'relist' || kind === 'release-state') {
        if (updated) {
          await rememberModerationGame(queryClient, scope, { ...game, ...updated });
        }
        refreshes.push(
          queryClient.invalidateQueries({ queryKey: ['games'] }),
          queryClient.invalidateQueries({ queryKey: ['game', game.id] }),
          queryClient.invalidateQueries({ queryKey: adminKeys.games() }),
          queryClient.invalidateQueries({ queryKey: adminKeys.builds() }),
        );
      }
      await Promise.all(refreshes);
    },
  });
  useEffect(() => {
    if (!spotlightActive || change.isSuccess) setAction(null);
  }, [spotlightActive, change.isSuccess]);
  const open = (next: Action) => {
    completedListing.current = false;
    change.reset();
    setAction(next);
  };
  const confirm = () => {
    if (!action || change.isPending) return;
    if (action.kind === 'early-access') {
      const email = action.email.trim();
      if (comingSoon && email) change.mutate({ ...action, email });
      return;
    }
    change.mutate(action);
  };
  const earlyAccess = action?.kind === 'early-access' ? action : undefined;

  return (
    <>
      {/* AccessEntry.dc.html `.grp`: one card with divided rows, not a card each (Kevin 12-12). */}
      <GlassMenu layout="list" label="Settings">
        {publishedVersion !== undefined && (
          <GlassRow className="mf-row">
            <span className="mf-grow">Published version</span>
            <span className="mf-sub">{publishedVersion ?? 'Not published'}</span>
          </GlassRow>
        )}
        <GlassMenuItem
          disabled={change.isPending}
          onClick={() => open({ kind: 'release-state', releaseState: comingSoon ? 'released' : 'coming_soon' })}
        >
          {comingSoon ? 'Release' : 'Coming Soon'}
        </GlassMenuItem>
        <GlassMenuItem key={listing} disabled={change.isPending} onClick={() => open({ kind: listing })}>
          {listing === 'relist' ? 'Relist' : 'Delist'}
        </GlassMenuItem>
        <GlassMenuItem
          ref={flagButton}
          disabled={change.isPending}
          onClick={() => open({ kind: 'flag-abuse', reason: 'harmful' })}
        >
          Flag abuse
        </GlassMenuItem>
        {comingSoon && (
          <GlassMenuItem disabled={change.isPending} onClick={() => open({ kind: 'early-access', email: '' })}>
            Grant access
          </GlassMenuItem>
        )}
      </GlassMenu>
      {spotlightActive && earlyAccess?.tester && (
        <RemoveEarlyAccessTesterDialog
          tester={earlyAccess.tester}
          onClose={() =>
            setAction((current) => (current === earlyAccess ? { ...earlyAccess, tester: undefined } : current))
          }
        />
      )}
      {spotlightActive && action && !earlyAccess?.tester && (
        <ConfirmDialog
          title={
            action.kind === 'release-state'
              ? action.releaseState === 'released'
                ? 'Release this game?'
                : 'Mark Coming Soon?'
              : titles[action.kind]
          }
          busy={change.isPending}
          error={change.isError ? 'Change could not be saved. Try again.' : undefined}
          onCancel={() => setAction(null)}
          onConfirm={confirm}
          returnFocus={(invoker) => {
            const fallback = flagButton.current;
            if (!fallback || fallback.closest('[inert]')) return;
            if (!completedListing.current && invoker?.isConnected && invoker !== document.body) invoker.focus();
            if (completedListing.current || document.activeElement !== invoker || invoker === document.body)
              fallback.focus();
          }}
        >
          <p>{game.title}</p>
          {action.kind === 'early-access' && (
            <>
              <label>
                Tester email
                <GlassInput
                  type="email"
                  readOnly={change.isPending}
                  value={action.email}
                  onChange={(event) => setAction({ ...action, email: event.target.value })}
                />
              </label>
              <EarlyAccessTesters
                gameId={game.id}
                accounts={new Map(budget.data?.accounts.map(({ userId, email }) => [userId, email]))}
                disabled={change.isPending}
                onRemove={(tester) => setAction({ ...action, tester })}
              />
            </>
          )}
          {action.kind === 'flag-abuse' && (
            <label>
              Reason
              <GlassSelect
                disabled={change.isPending}
                value={action.reason}
                onChange={(event) => setAction({ ...action, reason: event.target.value as FlagReason })}
              >
                <option value="spam">Spam</option>
                <option value="harmful">Harmful</option>
                <option value="other">Other</option>
              </GlassSelect>
            </label>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
