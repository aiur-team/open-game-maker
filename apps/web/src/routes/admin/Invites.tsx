import { AdminError } from './AdminError';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { adminKeys, adminRequest, invalidateAdmin, useInvites } from './api';
import { ConfirmDialog } from './ConfirmDialog';
import type { AdminInvitation } from './types';
import { GlassButton, GlassPane } from '../../components/glass/Glass';

// Play and room invitations on the instance; makers send them from their games, and any admin may revoke one.
export function Invites() {
  const invites = useInvites();
  const [pending, setPending] = useState<AdminInvitation | null>(null);
  const revoke = useMutation({
    mutationFn: (id: string) => adminRequest(`/admin/invites/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await invalidateAdmin(adminKeys.invites());
      setPending(null);
    },
  });
  const openPending = (next: AdminInvitation) => {
    revoke.reset();
    setPending(next);
  };
  const confirm = () => {
    if (!pending || revoke.isPending) return;
    revoke.mutate(pending.id);
  };

  if (invites.isPending) return <p className="admin-state">Loading invitations…</p>;
  if (invites.isError) return <AdminError errors={[invites.error]} />;
  return (
    <section>
      <h2>Invitations</h2>
      <GlassPane surface="card" className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Email</th>
              <th scope="col">Kind</th>
              <th scope="col">State</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {invites.data.invitations.map((invite) => (
              <tr key={invite.id}>
                <td data-label="Email">{invite.email}</td>
                <td data-label="Kind">{invite.kind}</td>
                <td data-label="State">{inviteState(invite)}</td>
                <td data-label="Actions">
                  {inviteState(invite) === 'pending' ? (
                    <GlassButton size="sm" type="button" onClick={() => openPending(invite)}>
                      Revoke
                    </GlassButton>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </GlassPane>
      {pending ? (
        <ConfirmDialog
          busy={revoke.isPending}
          error={revoke.isError ? 'Change could not be saved. Try again.' : undefined}
          title="Confirm invitation change?"
          onCancel={() => setPending(null)}
          onConfirm={confirm}
        >
          <p>{pending.email}</p>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

function inviteState(invite: AdminInvitation): 'accepted' | 'revoked' | 'expired' | 'pending' {
  if (invite.acceptedAt) return 'accepted';
  if (invite.revokedAt) return 'revoked';
  if (Date.parse(invite.expiresAt) <= Date.now()) return 'expired';
  return 'pending';
}
