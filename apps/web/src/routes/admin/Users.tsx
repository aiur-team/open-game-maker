import { AdminError } from './AdminError';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { adminKeys, adminRequest, invalidateAdmin, useAllowedUsers, useAdminBudget, useAdminMe } from './api';
import { ConfirmDialog } from './ConfirmDialog';
import { GlassUsers } from './GlassUsers';
import type { PersonChange } from './PersonSheet';
import type { AdminAllowedUser, AllowListRole } from './types';

/** Settings > People. */
export function Users() {
  const me = useAdminMe();
  const users = useAllowedUsers();
  const budget = useAdminBudget();
  const [pending, setPending] = useState<AdminAllowedUser | null>(null);
  const [resent, setResent] = useState<string[]>([]);
  const add = useMutation({
    mutationFn: (value: { email: string; role: AllowListRole }) =>
      adminRequest('/admin/users', { method: 'POST', json: value }),
    onSuccess: () => invalidateAdmin(adminKeys.users()),
  });
  const save = useMutation({
    mutationFn: async ({ user, change }: { user: AdminAllowedUser; change: PersonChange }) => {
      const path = `/admin/users/${encodeURIComponent(user.email)}`;
      if (change.role) await adminRequest(path, { method: 'PATCH', json: { role: change.role } });
      if (change.newGames !== undefined)
        await adminRequest(`${path}/weekly-budget`, { method: 'PUT', json: { newGames: change.newGames } });
      if (change.daily)
        await adminRequest(`/admin/allowances/${encodeURIComponent(change.daily.userId)}`, {
          method: 'PUT',
          json: { dailyMicroUsd: change.daily.microUsd },
        });
    },
    // Also after a failure: an earlier part may have been saved.
    onSettled: () => invalidateAdmin(adminKeys.users(), adminKeys.settings(), adminKeys.budget()),
  });
  const remove = useMutation({
    mutationFn: (user: AdminAllowedUser) =>
      adminRequest(`/admin/users/${encodeURIComponent(user.email)}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await invalidateAdmin(adminKeys.users());
      setPending(null);
    },
  });
  const invite = useMutation({
    mutationFn: (user: AdminAllowedUser) =>
      adminRequest(`/admin/users/${encodeURIComponent(user.email)}/invite`, { method: 'POST', json: {} }),
    onSuccess: (_, user) => setResent((emails) => [...emails, user.email]),
  });
  // A list that was read once stays, with an open sheet and its message, when reading it again fails.
  if (!users.data || !me.data) {
    return users.isPending || me.isPending ? (
      <p className="admin-state">Loading users…</p>
    ) : (
      <AdminError errors={[users.error, me.error]} />
    );
  }
  return (
    <>
      <GlassUsers
        budget={budget.data}
        budgetFailed={budget.isError && !budget.data}
        users={users.data.users}
        currentEmail={me.data.user.email.toLowerCase()}
        busy={add.isPending || save.isPending || remove.isPending || invite.isPending}
        inviteError={add.isError ? addError(add.error) : undefined}
        saveErrorEmail={save.isError ? save.variables?.user.email : undefined}
        resendErrorEmail={invite.isError ? invite.variables?.email : undefined}
        resentEmails={resent}
        onInvite={(email, role) => add.mutateAsync({ email, role })}
        onSave={(user, change) => save.mutateAsync({ user, change })}
        onResend={(user) => invite.mutate(user)}
        onRemove={(user) => {
          remove.reset();
          setPending(user);
        }}
      />
      {pending && (
        <ConfirmDialog
          busy={remove.isPending}
          error={remove.isError ? 'Change could not be saved. Try again.' : undefined}
          title="Remove user?"
          onCancel={() => setPending(null)}
          onConfirm={() => remove.mutate(pending)}
        >
          <p>{pending.email}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

function addError(error: unknown): string {
  const status = typeof error === 'object' && error !== null && 'status' in error ? Number(error.status) : 0;
  if (status === 409) return 'That address is already on the list.';
  return 'User could not be added. Try again.';
}
