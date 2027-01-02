import { useId, useState } from 'react';

import { Icon } from '../../components/Icon';
import { GlassField } from '../../components/glass';
import { GlassButton, GlassInput } from '../../components/glass/Glass';
import { GlassUserList, GlassUserRow } from '../../components/glass/GlassUserList';
import kit from '../glass-kit.module.css';
import { SettingsSheet } from '../settings/SettingsSheet';
import { hasJoined, personName, RoleChoice, sentText, userRoleLabel } from './glass-users-parts';
import { PersonSheet, type PersonChange } from './PersonSheet';
import type { AdminAllowedUser, AdminBudget, AllowListRole } from './types';

type Actions = {
  onInvite(email: string, role: AllowListRole): Promise<unknown>;
  onSave(user: AdminAllowedUser, change: PersonChange): Promise<unknown>;
  onRemove(user: AdminAllowedUser): void;
  onResend(user: AdminAllowedUser): void;
};

/** Everyone who may use the app: members, the people invited to it, and the invite (the People board). */
export function GlassUsers({
  users,
  currentEmail,
  busy,
  inviteError,
  saveErrorEmail,
  resendErrorEmail,
  resentEmails = [],
  budget,
  budgetFailed = false,
  onInvite,
  onSave,
  onRemove,
  onResend,
}: {
  users: AdminAllowedUser[];
  currentEmail: string;
  busy: boolean;
  inviteError?: string;
  saveErrorEmail?: string;
  resendErrorEmail?: string;
  /** Users whose invite was sent again on this visit; the server keeps no date for that. */
  resentEmails?: readonly string[];
  budget?: AdminBudget;
  budgetFailed?: boolean;
} & Actions) {
  const [inviting, setInviting] = useState(false);
  // The address alone: the person is read from the list, which has what was saved since.
  const [opened, setOpened] = useState<string | null>(null);
  const selected = users.find(({ email }) => email === opened);
  const active = users.filter(hasJoined);
  const invited = users.filter((user) => !hasJoined(user));
  const resendError = resendErrorEmail ? `Invite to ${resendErrorEmail} could not be sent. Try again.` : undefined;
  return (
    <div className="settings-columns">
      <div>
        {active.length > 0 && (
          <section className="settings-section">
            <h2 className="settings-cap">
              Members <span className={kit.cnt}>{active.length}</span>
            </h2>
            <GlassUserList label="Members" material="canvas">
              {active.map((user) => {
                const own = user.email === currentEmail;
                return (
                  <GlassUserRow
                    key={user.email}
                    name={personName(user)}
                    role={user.role}
                    detail={memberText(user, own)}
                    onClick={() => setOpened(user.email)}
                  />
                );
              })}
            </GlassUserList>
          </section>
        )}
        <GlassButton tone="create" labelStyle="display" glow block onClick={() => setInviting(true)}>
          <Icon name="plus" /> Invite someone
        </GlassButton>
      </div>
      {invited.length > 0 && (
        <section className="settings-section">
          <h2 className="settings-cap">
            Invited to the app <span className={kit.cnt}>{invited.length}</span>
          </h2>
          <GlassUserList label="Invited to the app" material="canvas">
            {invited.map((user) => (
              <GlassUserRow
                key={user.email}
                name={user.email}
                role="invited"
                detail={`${userRoleLabel[user.role]} · ${sentText(user, resentEmails.includes(user.email))}`}
                arrow={false}
                onClick={() => setOpened(user.email)}
                action={
                  user.role !== 'qa' && (
                    <GlassButton
                      material="canvas"
                      size="sm"
                      tone="ghost"
                      disabled={busy}
                      aria-label={`Resend the invite to ${user.email}`}
                      onClick={() => onResend(user)}
                    >
                      Resend
                    </GlassButton>
                  )
                }
              />
            ))}
          </GlassUserList>
          {resendError && <p role="alert">{resendError}</p>}
        </section>
      )}
      {inviting && (
        <InviteDialog busy={busy} error={inviteError} onInvite={onInvite} onClose={() => setInviting(false)} />
      )}
      {selected && (
        <PersonSheet
          key={selected.email}
          person={selected}
          account={budget?.accounts.find(({ email }) => email.toLowerCase() === selected.email.toLowerCase())}
          accountFailed={budgetFailed}
          own={selected.email === currentEmail}
          busy={busy}
          failed={selected.email === saveErrorEmail}
          onSave={(change) => onSave(selected, change)}
          onRemove={() => {
            onRemove(selected);
            setOpened(null);
          }}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
}

/** "Maker · 2 games a week": a player starts no games, and an admin has no limit unless one was set. */
function memberText(user: AdminAllowedUser, own: boolean) {
  const games = user.role === 'player' ? null : (user.weeklyBudget?.newGames ?? null);
  return [userRoleLabel[user.role], own && 'you', games !== null && `${games} ${games === 1 ? 'game' : 'games'} a week`]
    .filter(Boolean)
    .join(' · ');
}

function InviteDialog({
  busy,
  error,
  onInvite,
  onClose,
}: Pick<Actions, 'onInvite'> & { busy: boolean; error?: string; onClose(): void }) {
  const formId = useId();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AllowListRole>('player');
  // A failure from an earlier invite is not about this one.
  const [sent, setSent] = useState(false);
  return (
    <SettingsSheet
      title="Invite someone"
      saving={sent && busy}
      onClose={onClose}
      actions={
        <GlassButton tone="go" labelStyle="display" type="submit" form={formId} block disabled={busy}>
          Send invite
        </GlassButton>
      }
    >
      <form
        id={formId}
        className="people-sheet"
        onSubmit={(event) => {
          event.preventDefault();
          setSent(true);
          void onInvite(email.trim(), role)
            .then(onClose)
            .catch(() => {});
        }}
      >
        <GlassField id="invite-email" label="Email">
          <GlassInput
            id="invite-email"
            variant="flat"
            type="email"
            autoFocus
            required
            disabled={busy}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </GlassField>
        <RoleChoice value={role} disabled={busy} onChange={setRole} />
        {sent && error && <p role="alert">{error}</p>}
      </form>
    </SettingsSheet>
  );
}
