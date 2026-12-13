import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router';

import { StudioPageHeader } from '../../app/StudioChrome';
import { Icon } from '../../components/Icon';
import { GlassButton, GlassInput, GlassOrb, GlassPane, GlassProgress, GlassSheet } from '../../components/glass/Glass';
import { GlassSegmented } from '../../components/glass/GlassForms';
import { GlassUserList, GlassUserRow } from '../../components/glass/GlassUserList';
import type { AdminAllowedUser, AdminBudget, AllowListRole } from './types';
import '../games/game-access.css';
import './glass-users.css';

const roles: AllowListRole[] = ['player', 'maker', 'admin'];
const ADMIN_SECTIONS = [
  { value: 'budgets', label: 'Resources' },
  { value: 'builds', label: 'Work' },
  { value: 'intake', label: 'Intake' },
];
export const userRoleLabel: Record<AllowListRole | 'qa', string> = {
  player: 'Player',
  maker: 'Maker',
  admin: 'Admin',
  qa: 'QA',
};
const name = (user: AdminAllowedUser) => user.name || user.email;
const hasJoined = (user: AdminAllowedUser) => user.name != null || user.lastSignInAt !== null;

const landscapeQuery = '(orientation: landscape) and (max-height: 600px)';
function subscribeLandscape(onChange: () => void) {
  const media = window.matchMedia?.(landscapeQuery);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}
function landscapeSnapshot() {
  return window.matchMedia?.(landscapeQuery).matches ?? false;
}

function focusInviteEmail(form: HTMLFormElement | null) {
  form?.querySelector<HTMLInputElement>('input[type="email"]')?.focus();
}

function MailIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
    </svg>
  );
}

function UserSheetHost({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  if (!embedded) return children;
  return createPortal(<div className="glass-users glass-users-overlay">{children}</div>, document.body);
}

export function AdminDirectorySections({ people }: { people: boolean }) {
  const navigate = useNavigate();
  return (
    <nav className="glass-users-tabs" aria-label="Admin sections">
      <GlassSegmented
        label="Admin sections"
        value="directory"
        tone={people ? undefined : 'info'}
        variant={people ? undefined : 'flat'}
        options={[{ value: 'directory', label: people ? 'People' : 'Users' }, ...ADMIN_SECTIONS]}
        onValueChange={(value) => {
          if (value !== 'directory') navigate(`/admin/${value}`);
        }}
      />
    </nav>
  );
}

export function GlassUsers({
  users,
  currentEmail,
  busy,
  inviteError,
  roleErrorEmail,
  resendErrorEmail,
  people = false,
  embedded = false,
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
  people?: boolean;
  embedded?: boolean;
  budget?: AdminBudget;
  onInvite(email: string, role: AllowListRole): Promise<unknown>;
  onChange(user: AdminAllowedUser, role: AllowListRole): Promise<unknown>;
  onRemove(user: AdminAllowedUser, returnFocus?: () => void): void;
  onResend(user: AdminAllowedUser): void;
}) {
  const navigate = useNavigate();
  const { pathname, search, hash, state } = useLocation();
  const inviteRequested = (state as { openInvite?: unknown } | null)?.openInvite === true;
  const landscape = useSyncExternalStore(subscribeLandscape, landscapeSnapshot, () => false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [selected, setSelected] = useState<AdminAllowedUser | null>(null);
  const inviting = (inviteOpen || inviteRequested) && !landscape && !selected;
  const inlineInvite = landscape && !people;
  const back = useRef<HTMLButtonElement>(null);
  const directory = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const restoreUserFocus = useRef<(() => void) | null>(null);
  const inviteForm = useRef<HTMLFormElement>(null);
  const focusInviteOnOpen = useRef(false);
  useEffect(() => {
    if (!inviteRequested) return;
    setInviteOpen(true);
    focusInviteEmail(inviteForm.current);
    void navigate({ pathname, search, hash }, { replace: true, state: null, preventScrollReset: true });
  }, [inviteRequested, navigate, pathname, search, hash]);
  useEffect(() => {
    if (!inviting || !focusInviteOnOpen.current) return;
    focusInviteOnOpen.current = false;
    focusInviteEmail(inviteForm.current);
  }, [inviting]);
  useEffect(() => {
    if (!selected) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const restoreFocus = () => {
      const target =
        previous?.isConnected && previous !== document.body ? previous : (back.current ?? directory.current);
      target?.focus();
    };
    restoreUserFocus.current = restoreFocus;
    return restoreFocus;
  }, [selected]);
  useEffect(() => {
    if (!selected) return;
    const firstButton = sheet.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    (firstButton ?? sheet.current)?.focus();
  }, [embedded, selected]);
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<AllowListRole>('player');
  const [editRole, setEditRole] = useState<AllowListRole>('player');
  const inviteGeneration = useRef(0);
  const userSheetGeneration = useRef(0);
  const active = users.filter(hasJoined);
  const invited = users.filter((user) => !hasJoined(user));
  const memberHeading = people ? 'Members' : 'Users';
  const resendError = resendErrorEmail ? `Invite to ${resendErrorEmail} could not be sent. Try again.` : undefined;
  const accounts = new Map(budget?.accounts.map((account) => [account.email.toLowerCase(), account]));
  const openUser = (user: AdminAllowedUser) => {
    userSheetGeneration.current += 1;
    setSelected(user);
    setEditRole(user.role === 'qa' ? 'player' : user.role);
  };
  const closeInvite = () => {
    inviteGeneration.current += 1;
    setInviteRole('player');
    setInviteOpen(false);
  };
  const closeUser = () => {
    userSheetGeneration.current += 1;
    setSelected(null);
  };
  const renderMember = (user: AdminAllowedUser) => {
    const account = accounts.get(user.email.toLowerCase());
    const showEnergy = account && account.dailyMicroUsd > 0 && (user.role === 'admin' || user.role === 'maker');
    return (
      <GlassUserRow
        key={user.email}
        name={name(user)}
        role={user.role}
        onClick={() => openUser(user)}
        detail={
          <>
            {userRoleLabel[user.role]}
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
        }
      />
    );
  };
  const renderInvite = (user: AdminAllowedUser) => {
    const detail = `Invited · ${userRoleLabel[user.role]}`;
    if (!people) {
      return (
        <GlassUserRow
          key={user.email}
          name={user.email}
          role="invited"
          detail={detail}
          onClick={() => openUser(user)}
        />
      );
    }
    return (
      <GlassUserRow
        key={user.email}
        name={user.email}
        role="invited"
        detail={detail}
        action={
          user.role !== 'qa' && (
            <GlassButton size="sm" tone="ghost" disabled={busy} onClick={() => onResend(user)}>
              Resend
            </GlassButton>
          )
        }
      />
    );
  };
  const segment = (role: AllowListRole, setRole: (value: AllowListRole) => void, editing?: AdminAllowedUser) => (
    <GlassSegmented
      label="Type"
      value={role}
      disabled={busy || editing?.email === currentEmail}
      tone="info"
      block
      variant="flat"
      options={roles.map((value) => ({ value, label: userRoleLabel[value] }))}
      onValueChange={(value) => setRole(value as AllowListRole)}
    />
  );
  return (
    <div className={embedded ? 'glass-users' : 'game-access glass-users'} data-landscape={inlineInvite || undefined}>
      {!embedded && (
        <>
          <div className="game-access-glows" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </div>
          <StudioPageHeader
            title={inviting ? 'Invite' : 'Admin'}
            onBack={() => (inviting ? closeInvite() : navigate(people ? '/all' : '/admin'))}
            backRef={back}
            action={
              !inviting ? (
                <GlassOrb
                  size="sm"
                  tone={people ? 'create' : 'info'}
                  glow={people}
                  aria-label="Invite user"
                  onClick={() => {
                    if (people) navigate('/admin/users', { state: { openInvite: true } });
                    else {
                      if (landscape) focusInviteEmail(inviteForm.current);
                      else focusInviteOnOpen.current = true;
                      setInviteOpen(true);
                    }
                  }}
                >
                  <Icon name="plus" />
                </GlassOrb>
              ) : undefined
            }
          />
        </>
      )}
      <div className="glass-users-layout">
        {!inviting && !embedded && <AdminDirectorySections people={people} />}
        {!inviting && (
          <div ref={directory} className="glass-users-directory" tabIndex={-1}>
            {active.length > 0 && (
              <section>
                <h2 className="game-access-caption glass-users-active-heading">
                  {memberHeading} <span className="glass-users-count">{active.length}</span>
                </h2>
                <GlassUserList label={memberHeading}>{active.map(renderMember)}</GlassUserList>
              </section>
            )}
            {invited.length > 0 && (
              <section>
                <h2 className="game-access-caption">
                  Invited <span className="glass-users-count">{invited.length}</span>
                </h2>
                <GlassUserList label="Invited">{invited.map(renderInvite)}</GlassUserList>
              </section>
            )}
            {users.length === 0 && !inviteError && <p role="status">No users yet.</p>}
            {people && (
              <Link
                className="ogm-glass-row ogm-glass-pane ogm-surface-card glass-users-agents"
                to="/all/activity"
                state={{ fromAdmin: true }}
              >
                <Icon name="activity" />
                <strong>All agents</strong>
                {budget && <span className="glass-users-count">{budget.inUse.new_game + budget.inUse.edit}</span>}
              </Link>
            )}
            {inviteError && !inlineInvite && !selected && <p role="alert">{inviteError}</p>}
            {resendError && !selected && <p role="alert">{resendError}</p>}
          </div>
        )}
        <form
          ref={inviteForm}
          className="glass-users-form"
          hidden={!inviting && !inlineInvite}
          onSubmit={(event) => {
            event.preventDefault();
            const generation = inviteGeneration.current;
            void onInvite(email.trim(), inviteRole)
              .then(() => {
                if (generation !== inviteGeneration.current) return;
                setEmail('');
                setInviteRole('player');
                setInviteOpen(false);
              })
              .catch(() => {});
          }}
        >
          {inlineInvite && <div className="game-access-caption">Invite</div>}
          <GlassPane surface="card" className="glass-users-invite-pane">
            <label className="glass-users-input">
              <MailIcon />
              <GlassInput
                variant="flat"
                type="email"
                placeholder="Email"
                aria-label="Email"
                required
                disabled={busy}
                value={email}
                onChange={(event) => {
                  setInviteOpen(true);
                  setEmail(event.target.value);
                }}
              />
            </label>
            {segment(inviteRole, (role) => {
              setInviteOpen(true);
              setInviteRole(role);
            })}
          </GlassPane>
          {inviteError && !selected && <p role="alert">{inviteError}</p>}
          <GlassButton
            tone="info"
            glow={!inlineInvite}
            block
            className="glass-users-primary"
            type="submit"
            disabled={busy}
          >
            Send invite
          </GlassButton>
        </form>
      </div>
      {selected && (
        <UserSheetHost embedded={embedded}>
          <div className="ogm-glass-scrim glass-users-scrim" aria-hidden="true" onClick={closeUser} />
          <GlassSheet
            ref={sheet}
            surface="card"
            className="glass-users-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={name(selected)}
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                closeUser();
              }
              if (event.key !== 'Tab') return;
              const buttons = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
              );
              if (!buttons.length) {
                event.preventDefault();
                return;
              }
              if (event.target === event.currentTarget) {
                event.preventDefault();
                (event.shiftKey ? buttons.at(-1) : buttons[0])?.focus();
                return;
              }
              if (event.shiftKey && document.activeElement === buttons[0]) {
                event.preventDefault();
                buttons.at(-1)?.focus();
              } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
                event.preventDefault();
                buttons[0]?.focus();
              }
            }}
          >
            <span className="game-access-avatar glass-users-large" aria-hidden="true">
              {name(selected).charAt(0).toUpperCase()}
            </span>
            <h2>{name(selected)}</h2>
            {selected.role === 'qa' ? <p>QA</p> : segment(editRole, setEditRole, selected)}
            {selected.email === roleErrorEmail && <p role="alert">Change could not be saved. Try again.</p>}
            {selected.email === resendErrorEmail && <p role="alert">{resendError}</p>}
            {!hasJoined(selected) && selected.role !== 'qa' && (
              <GlassButton tone="ghost" block disabled={busy} onClick={() => onResend(selected)}>
                Resend invite
              </GlassButton>
            )}
            <div className="glass-users-sheet-actions">
              {selected.email !== currentEmail && (
                <GlassButton
                  tone="danger"
                  glow
                  disabled={busy}
                  onClick={() => {
                    onRemove(selected, restoreUserFocus.current ?? undefined);
                    closeUser();
                  }}
                >
                  Remove user
                </GlassButton>
              )}
              <GlassButton
                tone="info"
                glow
                className="glass-users-done"
                disabled={busy}
                onClick={() => {
                  const generation = userSheetGeneration.current;
                  if (selected.role === 'qa') return closeUser();
                  void onChange(selected, editRole)
                    .then(() => {
                      if (generation === userSheetGeneration.current) closeUser();
                    })
                    .catch(() => {});
                }}
              >
                Done
              </GlassButton>
            </div>
          </GlassSheet>
        </UserSheetHost>
      )}
    </div>
  );
}
