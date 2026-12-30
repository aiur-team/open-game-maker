import { AdminError } from './AdminError';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router';

import { StudioPageHeader, useApprovedDesktopLayout } from '../../app/StudioChrome';
import { AdminTools } from './AdminTools';
import { adminKeys, adminRequest, invalidateAdmin, useAllowedUsers, useAdminBudget, useAdminMe } from './api';
import { ConfirmDialog } from './ConfirmDialog';
import { AdminDirectorySections, GlassUsers, userRoleLabel } from './GlassUsers';
import { WeeklyBudget } from './WeeklyBudget';
import type { AdminAllowedUser, AllowListRole } from './types';
import { GlassButton } from '../../components/glass/Glass';
import { GlassSelect } from '../../components/glass/GlassForms';

const ROLES: AllowListRole[] = ['player', 'maker', 'admin'];

type Pending = { kind: 'remove'; user: AdminAllowedUser; returnFocus?: () => void };

// Built once: the first default-locale formatter construction is the expensive one.
const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: 'short' });

function lastSignIn(user: AdminAllowedUser): string {
  return user.lastSignInAt ? dateOnly.format(new Date(user.lastSignInAt)) : 'Never';
}

export function Users({ people = false }: { people?: boolean }) {
  const navigate = useNavigate();
  const desktop = useApprovedDesktopLayout();
  const embedded = people && desktop;
  const me = useAdminMe();
  const users = useAllowedUsers();
  const budget = useAdminBudget(people);
  const inUse = budget.data?.inUse;
  const tools = people && <AdminTools activeAgents={inUse && inUse.new_game + inUse.edit} />;
  const [pending, setPending] = useState<Pending | null>(null);
  const [resent, setResent] = useState<string[]>([]);
  const add = useMutation({
    mutationFn: (value: { email: string; role: AllowListRole }) =>
      adminRequest('/admin/users', { method: 'POST', json: value }),
    onSuccess: () => invalidateAdmin(adminKeys.users()),
  });
  const changeRole = useMutation({
    mutationFn: ({ user, role }: { user: AdminAllowedUser; role: AllowListRole }) =>
      adminRequest(`/admin/users/${encodeURIComponent(user.email)}`, { method: 'PATCH', json: { role } }),
    onSuccess: () => invalidateAdmin(adminKeys.users()),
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
  if (users.isPending || !me.data || users.isError || me.isError) {
    return (
      <>
        {!embedded && <StudioPageHeader title="Admin" onBack={() => navigate(people ? '/all' : '/admin')} />}
        {people && (
          <div className="glass-users-layout">
            {!embedded && <AdminDirectorySections people />}
            {tools}
          </div>
        )}
        {users.isPending || me.isPending ? (
          <p className="admin-state">Loading users…</p>
        ) : (
          <AdminError errors={[users.error, me.error]} />
        )}
      </>
    );
  }
  return (
    <>
      <GlassUsers
        people={people}
        embedded={embedded}
        budget={people ? budget.data : undefined}
        tools={tools}
        users={users.data.users}
        currentEmail={me.data.user.email.toLowerCase()}
        busy={add.isPending || changeRole.isPending || remove.isPending || invite.isPending}
        inviteError={add.isError ? addError(add.error) : undefined}
        roleErrorEmail={changeRole.isError ? changeRole.variables?.user.email : undefined}
        resendErrorEmail={invite.isError ? invite.variables?.email : undefined}
        resentEmails={resent}
        onInvite={(email, role) => add.mutateAsync({ email, role })}
        onChange={(user, role) => (user.role === role ? Promise.resolve() : changeRole.mutateAsync({ user, role }))}
        onResend={(user) => invite.mutate(user)}
        onRemove={(user, returnFocus) => {
          remove.reset();
          setPending({ kind: 'remove', user, returnFocus });
        }}
      />
      {pending && (
        <ConfirmDialog
          busy={remove.isPending}
          error={remove.isError ? 'Change could not be saved. Try again.' : undefined}
          title="Remove user?"
          returnFocus={pending.returnFocus}
          onCancel={() => setPending(null)}
          onConfirm={() => remove.mutate(pending.user)}
        >
          <p>{pending.user.email}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

export function UsersTable({
  busy = false,
  currentEmail,
  budgetFailed = false,
  onSaveBudget = () => {},
  inviteFailed = false,
  roleFailed = false,
  users,
  onChangeRole,
  onInvite,
  onRemove,
}: {
  busy?: boolean;
  currentEmail: string;
  budgetFailed?: boolean;
  onSaveBudget?(user: AdminAllowedUser, budget: { newGames: number | null }): void;
  inviteFailed?: boolean;
  roleFailed?: boolean;
  users: AdminAllowedUser[];
  onChangeRole(user: AdminAllowedUser, role: AllowListRole): void;
  onInvite(user: AdminAllowedUser): void;
  onRemove(user: AdminAllowedUser): void;
}) {
  return (
    <>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">Email</th>
              <th scope="col">Role</th>
              <th scope="col">Weekly new games</th>
              <th scope="col">Last sign-in</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => {
              const self = user.email === currentEmail;
              return (
                <tr key={user.email}>
                  <td data-label="Email">{user.email}</td>
                  <td data-label="Role">
                    <GlassSelect
                      aria-label={`Role for ${user.email}`}
                      disabled={self || busy || user.role === 'qa'}
                      value={user.role}
                      onChange={(event) => onChangeRole(user, event.target.value as AllowListRole)}
                    >
                      {user.role === 'qa' && <option value="qa">QA</option>}
                      {ROLES.map((value) => (
                        <option key={value} value={value}>
                          {userRoleLabel[value]}
                        </option>
                      ))}
                    </GlassSelect>
                  </td>
                  <td data-label="Weekly new games">
                    <WeeklyBudget
                      key={`${user.email}:${user.role}:${JSON.stringify(user.weeklyBudget)}`}
                      user={user}
                      busy={busy}
                      onSave={onSaveBudget}
                    />
                  </td>
                  <td data-label="Last sign-in">{lastSignIn(user)}</td>
                  <td data-label="Actions">
                    <div className="admin-row-actions">
                      <GlassButton size="sm" disabled={busy || user.role === 'qa'} onClick={() => onInvite(user)}>
                        Resend invite
                      </GlassButton>
                      {self ? null : (
                        <GlassButton
                          size="sm"
                          aria-label={`Remove ${user.email}`}
                          disabled={busy}
                          onClick={() => onRemove(user)}
                        >
                          Remove user
                        </GlassButton>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {budgetFailed ? <p role="alert">Budget could not be saved. Try again.</p> : null}
      {roleFailed ? (
        <p className="admin-dialog-error" role="alert">
          Role could not be changed. Try again.
        </p>
      ) : null}
      {inviteFailed ? (
        <p className="admin-dialog-error" role="alert">
          Invite could not be sent. Try again.
        </p>
      ) : null}
    </>
  );
}

function addError(error: unknown): string {
  const status = typeof error === 'object' && error !== null && 'status' in error ? Number(error.status) : 0;
  if (status === 409) return 'That address is already on the list.';
  return 'User could not be added. Try again.';
}
