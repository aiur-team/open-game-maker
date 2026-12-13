import { AdminError } from './AdminError';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { adminKeys, adminRequest, invalidateAdmin, useAdminBuilds } from './api';
import { ConfirmDialog } from './ConfirmDialog';
import {
  earlyAccessQueryKey,
  EarlyAccessTesters,
  RemoveEarlyAccessTesterDialog,
  type EarlyAccessTester,
} from './EarlyAccessTesters';
import type { AdminGame } from './types';
import { GlassButton, GlassInput } from '../../components/glass/Glass';
import { GlassSelect } from '../../components/glass/GlassForms';

type ListingAction = { kind: 'delist' | 'relist'; game: AdminGame };
type Action = ListingAction | { kind: 'flag' | 'release' | 'coming_soon' | 'grant'; game: AdminGame };
const actionTitles: Record<Action['kind'], string> = {
  delist: 'Delist this game?',
  relist: 'Relist this game?',
  flag: 'Flag this game?',
  grant: 'Grant early access?',
  release: 'Release this game?',
  coming_soon: 'Mark Coming Soon?',
};

export function Oversight() {
  const data = useAdminBuilds();
  const [testerToRemove, setTesterToRemove] = useState<EarlyAccessTester | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [reason, setReason] = useState<'spam' | 'harmful' | 'other'>('harmful');
  const [email, setEmail] = useState('');
  const listing = useMutation({
    mutationFn: ({ kind, game }: ListingAction) =>
      adminRequest(`/admin/games/${encodeURIComponent(game.id)}/${kind}`, { method: 'POST' }),
    onSuccess: async () => {
      await invalidateAdmin(adminKeys.builds());
      setAction(null);
    },
  });
  const flag = useMutation({
    mutationFn: (gameId: string) =>
      adminRequest(`/admin/games/${encodeURIComponent(gameId)}/flag-abuse`, { method: 'POST', json: { reason } }),
    onSuccess: async () => {
      await invalidateAdmin(adminKeys.builds());
      setAction(null);
    },
  });
  const release = useMutation({
    mutationFn: (value: { gameId: string; releaseState: 'released' | 'coming_soon' }) =>
      adminRequest(`/games/${encodeURIComponent(value.gameId)}`, {
        method: 'PATCH',
        json: { releaseState: value.releaseState },
      }),
    onSuccess: async () => {
      await invalidateAdmin(adminKeys.builds());
      setAction(null);
    },
  });
  const grant = useMutation({
    mutationFn: (gameId: string) =>
      adminRequest(`/admin/games/${encodeURIComponent(gameId)}/early-access`, {
        method: 'POST',
        json: { email },
      }),
    onSuccess: async (_, gameId) => {
      await invalidateAdmin(earlyAccessQueryKey(gameId));
      setAction(null);
      setEmail('');
    },
  });
  const mutations = { delist: listing, relist: listing, flag, release, coming_soon: release, grant };
  const activeMutation = mutations[action?.kind ?? 'release'];
  const openAction = (next: Action) => {
    listing.reset();
    flag.reset();
    release.reset();
    grant.reset();
    setAction(next);
  };
  const confirm = () => {
    if (!action || activeMutation.isPending) return;
    if (action.kind === 'delist' || action.kind === 'relist') listing.mutate(action);
    else if (action.kind === 'flag') flag.mutate(action.game.id);
    else if (action.kind === 'grant') {
      if (email) grant.mutate(action.game.id);
    } else
      release.mutate({ gameId: action.game.id, releaseState: action.kind === 'release' ? 'released' : 'coming_soon' });
  };

  if (data.isPending) return <p className="admin-state">Loading games…</p>;
  if (data.isError) return <AdminError errors={[data.error]} />;
  const latest = new Map<string, (typeof data.data.builds)[number]>();
  for (const build of data.data.builds) if (!latest.has(build.game.id)) latest.set(build.game.id, build);
  const owners = new Map(data.data.accounts.map((account) => [account.userId, account.email]));

  return (
    <section>
      <p className="admin-kicker">Instance</p>
      <h2>Game oversight</h2>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Game</th>
              <th scope="col">Owner</th>
              <th scope="col">Visibility</th>
              <th scope="col">Published version</th>
              <th scope="col">Last build</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {data.data.games.map((game) => (
              <tr key={game.id}>
                <td data-label="Game">{game.title}</td>
                <td data-label="Owner">{owners.get(game.ownerId) ?? 'Unknown'}</td>
                <td data-label="Visibility">{game.delistedAt ? 'delisted' : game.visibility}</td>
                <td data-label="Published version">{game.publishedVersion ?? 'Not published'}</td>
                <td data-label="Last build">{latest.get(game.id)?.job.state ?? 'No builds'}</td>
                <td data-label="Actions">
                  <div className="admin-row-actions">
                    <GlassButton
                      size="sm"
                      onClick={() =>
                        openAction({ kind: game.releaseState === 'coming_soon' ? 'release' : 'coming_soon', game })
                      }
                    >
                      {game.releaseState === 'coming_soon' ? 'Release' : 'Coming Soon'}
                    </GlassButton>
                    {game.releaseState === 'coming_soon' && (
                      <GlassButton size="sm" onClick={() => openAction({ kind: 'grant', game })}>
                        Grant access
                      </GlassButton>
                    )}
                    <GlassButton
                      size="lg"
                      disabled={listing.isPending || flag.isPending}
                      onClick={() => openAction({ kind: game.delistedAt ? 'relist' : 'delist', game })}
                    >
                      {game.delistedAt ? 'Relist' : 'Delist'}
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      disabled={listing.isPending || flag.isPending}
                      onClick={() => openAction({ kind: 'flag', game })}
                    >
                      Flag abuse
                    </GlassButton>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {testerToRemove ? (
        <RemoveEarlyAccessTesterDialog tester={testerToRemove} onClose={() => setTesterToRemove(null)} />
      ) : action ? (
        <ConfirmDialog
          busy={activeMutation.isPending}
          error={activeMutation.isError ? 'Change could not be saved. Try again.' : undefined}
          title={actionTitles[action.kind]}
          onCancel={() => setAction(null)}
          onConfirm={confirm}
        >
          <p>{action.game.title}</p>
          {action.kind === 'grant' && (
            <>
              <label>
                Tester email
                <GlassInput type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
              </label>
              <EarlyAccessTesters
                gameId={action.game.id}
                accounts={owners}
                disabled={grant.isPending}
                onRemove={setTesterToRemove}
              />
            </>
          )}
          {action.kind === 'flag' ? (
            <label>
              Reason
              <GlassSelect value={reason} onChange={(event) => setReason(event.target.value as typeof reason)}>
                <option value="spam">Spam</option>
                <option value="harmful">Harmful</option>
                <option value="other">Other</option>
              </GlassSelect>
            </label>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
