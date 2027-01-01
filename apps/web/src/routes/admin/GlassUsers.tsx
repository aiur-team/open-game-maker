import { useEffect, useRef, useState } from 'react';

import { Icon } from '../../components/Icon';
import { GlassDialog } from '../../components/glass';
import { GlassButton, GlassInput, GlassProgress, GlassSheet } from '../../components/glass/Glass';
import { GlassSegmented } from '../../components/glass/GlassForms';
import { GlassUserList, GlassUserRow, userInitial } from '../../components/glass/GlassUserList';
import kit from '../glass-kit.module.css';
import { keepKeysInSheet, sentText, useLandscapeUsers, UserSheetHost } from './glass-users-parts';
import type { AdminAllowedUser, AdminBudget, AllowListRole } from './types';
import './glass-users.css';

const roles: AllowListRole[] = ['player', 'maker', 'admin'];
export const userRoleLabel: Record<AllowListRole | 'qa', string> = {
  player: 'Player',
  maker: 'Maker',
  admin: 'Admin',
  qa: 'QA',
};
const name = (user: AdminAllowedUser) => user.name || user.email;
const hasJoined = (user: AdminAllowedUser) => user.name != null || user.lastSignInAt !== null;

type Actions = {
  onInvite(email: string, role: AllowListRole): Promise<unknown>;
  onChange(user: AdminAllowedUser, role: AllowListRole): Promise<unknown>;
  onRemove(user: AdminAllowedUser, returnFocus?: () => void): void;
  onResend(user: AdminAllowedUser): void;
};

/** Everyone who may use the app: members, the people invited to it, and the invite (the People board). */
export function GlassUsers({
  users,
  currentEmail,
  busy,
  inviteError,
  roleErrorEmail,
  resendErrorEmail,
  resentEmails = [],
  budget,
  onInvite,
  onChange,
  onRemove,
  onResend,
}: {
  users: AdminAllowedUser[];
  currentEmail: string;
  busy: boolean;
  inviteError?: string;
  roleErrorEmail?: string;
  resendErrorEmail?: string;
  /** Users whose invite was sent again on this visit; the server keeps no date for that. */
  resentEmails?: readonly string[];
  budget?: AdminBudget;
} & Actions) {
  const [inviting, setInviting] = useState(false);
  const [selected, setSelected] = useState<AdminAllowedUser | null>(null);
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
                const detail = <MemberDetail user={user} own={own} budget={budget} />;
                // Your own row opens nothing: nobody changes their own role.
                return own ? (
                  <GlassUserRow key={user.email} name={name(user)} role={user.role} detail={detail} />
                ) : (
                  <GlassUserRow
                    key={user.email}
                    name={name(user)}
                    role={user.role}
                    detail={detail}
                    onClick={() => setSelected(user)}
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
                onClick={() => setSelected(user)}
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
          {resendError && !selected && <p role="alert">{resendError}</p>}
        </section>
      )}
      {inviting && (
        <InviteDialog busy={busy} error={inviteError} onInvite={onInvite} onClose={() => setInviting(false)} />
      )}
      {selected && (
        <UserSheet
          key={selected.email}
          selected={selected}
          currentEmail={currentEmail}
          busy={busy}
          roleErrorEmail={roleErrorEmail}
          resendError={selected.email === resendErrorEmail ? resendError : undefined}
          onChange={onChange}
          onRemove={onRemove}
          onResend={onResend}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}

function MemberDetail({ user, own, budget }: { user: AdminAllowedUser; own: boolean; budget?: AdminBudget }) {
  const account = budget?.accounts.find(({ email }) => email.toLowerCase() === user.email.toLowerCase());
  const showEnergy = account && account.dailyMicroUsd > 0 && (user.role === 'admin' || user.role === 'maker');
  return (
    <>
      {userRoleLabel[user.role]}
      {own && ' · you'}
      {showEnergy && (
        <span className="glass-users-energy">
          <img src="/resources/minerals.svg" alt="" width={14} height={14} />
          <GlassProgress
            as="span"
            className="glass-users-meter"
            label="Daily minerals remaining"
            tone="minerals"
            value={Math.round((account.remainingMicroUsd / account.dailyMicroUsd) * 100)}
          />
        </span>
      )}
    </>
  );
}

function RoleChoice({
  value,
  disabled,
  onChange,
}: {
  value: AllowListRole;
  disabled: boolean;
  onChange(role: AllowListRole): void;
}) {
  return (
    <GlassSegmented
      label="Role"
      value={value}
      disabled={disabled}
      block
      options={roles.map((role) => ({ value: role, label: userRoleLabel[role] }))}
      onValueChange={(role) => onChange(role as AllowListRole)}
    />
  );
}

function InviteDialog({
  busy,
  error,
  onInvite,
  onClose,
}: Pick<Actions, 'onInvite'> & { busy: boolean; error?: string; onClose(): void }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AllowListRole>('player');
  // A failure from an earlier invite is not about this one.
  const [sent, setSent] = useState(false);
  return (
    <GlassDialog
      className="settings-device-confirm"
      backdropClassName="settings-device-scrim"
      title="Invite someone"
      onClose={onClose}
    >
      <form
        className="glass-users-invite"
        onSubmit={(event) => {
          event.preventDefault();
          setSent(true);
          void onInvite(email.trim(), role)
            .then(onClose)
            .catch(() => {});
        }}
      >
        <GlassInput
          variant="flat"
          type="email"
          placeholder="Email"
          aria-label="Email"
          autoFocus
          required
          disabled={busy}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <RoleChoice value={role} disabled={busy} onChange={setRole} />
        {sent && error && <p role="alert">{error}</p>}
        <div className="glass-users-sheet-actions">
          <GlassButton tone="ghost" labelStyle="display" onClick={onClose}>
            Cancel
          </GlassButton>
          <GlassButton tone="go" labelStyle="display" type="submit" disabled={busy}>
            Send invite
          </GlassButton>
        </div>
      </form>
    </GlassDialog>
  );
}

function UserSheet({
  selected,
  currentEmail,
  busy,
  roleErrorEmail,
  resendError,
  onChange,
  onRemove,
  onResend,
  onClose,
}: Omit<Actions, 'onInvite'> & {
  selected: AdminAllowedUser;
  currentEmail: string;
  busy: boolean;
  roleErrorEmail?: string;
  resendError?: string;
  onClose(): void;
}) {
  const landscape = useLandscapeUsers();
  const sheet = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<(() => void) | null>(null);
  const open = useRef(true);
  const [editRole, setEditRole] = useState<AllowListRole>(selected.role === 'qa' ? 'player' : selected.role);
  useEffect(() => {
    open.current = true;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const restore = () => {
      if (previous?.isConnected && previous !== document.body) previous.focus();
    };
    restoreFocus.current = restore;
    const firstButton = sheet.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    (firstButton ?? sheet.current)?.focus();
    return () => {
      open.current = false;
      restore();
    };
  }, []);
  return (
    <UserSheetHost landscape={landscape}>
      <div className="ogm-glass-scrim glass-users-scrim" aria-hidden="true" onClick={onClose} />
      <GlassSheet
        ref={sheet}
        edge="cut"
        className="glass-users-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={name(selected)}
        tabIndex={-1}
        onKeyDown={(event) => keepKeysInSheet(event, onClose)}
      >
        <span className="ogm-user-avatar glass-users-large" data-role={selected.role} aria-hidden="true">
          {userInitial(name(selected))}
        </span>
        <h2>{name(selected)}</h2>
        {selected.role === 'qa' ? (
          <p>QA</p>
        ) : (
          <RoleChoice value={editRole} disabled={busy || selected.email === currentEmail} onChange={setEditRole} />
        )}
        {selected.email === roleErrorEmail && <p role="alert">Change could not be saved. Try again.</p>}
        {resendError && <p role="alert">{resendError}</p>}
        {!hasJoined(selected) && selected.role !== 'qa' && (
          <GlassButton
            tone="ghost"
            material="canvas"
            labelStyle="display"
            block
            disabled={busy}
            onClick={() => onResend(selected)}
          >
            Resend invite
          </GlassButton>
        )}
        <div className="glass-users-sheet-actions">
          {selected.email !== currentEmail && (
            <GlassButton
              tone="danger"
              material="canvas"
              labelStyle="display"
              disabled={busy}
              onClick={() => {
                onRemove(selected, restoreFocus.current ?? undefined);
                onClose();
              }}
            >
              Remove user
            </GlassButton>
          )}
          <GlassButton
            tone="info"
            material="canvas"
            edge="cut"
            labelStyle="display"
            className="glass-users-done"
            disabled={busy}
            onClick={() => {
              if (selected.role === 'qa') return onClose();
              void onChange(selected, editRole)
                .then(() => {
                  if (open.current) onClose();
                })
                .catch(() => {});
            }}
          >
            Done
          </GlassButton>
        </div>
      </GlassSheet>
    </UserSheetHost>
  );
}
