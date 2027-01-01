import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';

import {
  GlassButton,
  GlassDialog,
  GlassField,
  GlassInput,
  GlassMenuItem,
  GlassSegmented,
  GlassTag,
  GlassUserList,
  GlassUserRow,
} from '../../../components/glass';
import { api } from '../../../lib/api/client';
import { adminKeys } from '../../../routes/admin/api';
import { useLandscapeUsers } from '../../../routes/admin/glass-users-parts';
import { ActivityTool } from './ActivityTool';
import { ForksTool } from './ForksTool';
import type { ToolGame, ToolName } from './GameTools';
/* Before PreviewRows: this order is the order of their styles. */
import { VersionsTool, type VersionsHead } from './VersionsTool';
import { PreviewsTool } from './PreviewRows';
import { accessPath, gameAccessKey, useAccess, type AccessUser as User } from './game-access';
import './menu-family.css';
import './access-tool.css';

const ACCESS = [
  { value: 'hide', label: 'Hide' },
  { value: 'play', label: 'Play' },
  { value: 'edit', label: 'Edit' },
] as const;
const ROLE_LABELS: Record<User['role'], string> = { admin: 'Admin', maker: 'Maker', player: 'Player' };

function InviteByEmail({ gameId }: { gameId: string }) {
  const queryClient = useQueryClient();
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const invite = useMutation({
    mutationFn: (recipient: string) =>
      api('/invites', { method: 'POST', json: { kind: 'play', email: recipient, gameId } }),
    retry: false,
    onSuccess: () => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: adminKeys.invites() });
      void queryClient.invalidateQueries({ queryKey: gameAccessKey(gameId) });
    },
  });

  function close() {
    if (!invite.isPending) setOpen(false);
  }

  return (
    <>
      <GlassMenuItem
        onClick={() => {
          invite.reset();
          setEmail('');
          setOpen(true);
        }}
      >
        Invite by email
      </GlassMenuItem>
      {invite.isSuccess ? <p role="status">Invitation sent.</p> : null}
      {open ? (
        <GlassDialog title="Invite by email" backdropClassName="access-invite-scrim" onClose={close}>
          <form
            className="access-invite"
            onSubmit={(event) => {
              event.preventDefault();
              const recipient = email.trim();
              if (recipient && !invite.isPending) invite.mutate(recipient);
            }}
          >
            <GlassField id={fieldId} label="Email">
              <GlassInput
                id={fieldId}
                type="email"
                autoComplete="email"
                required
                disabled={invite.isPending}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </GlassField>
            {invite.isError ? <p role="alert">Couldn’t send the invitation. Try again.</p> : null}
            <div className="mf-quiet">
              <GlassButton size="sm" disabled={invite.isPending} onClick={close}>
                Cancel
              </GlassButton>
              <GlassButton tone="go" size="sm" type="submit" disabled={invite.isPending}>
                {invite.isPending ? 'Sending…' : 'Send invitation'}
              </GlassButton>
            </div>
          </form>
        </GlassDialog>
      ) : null}
    </>
  );
}

function AccessTool({ gameId, ownerId, page = false }: { gameId: string; ownerId: string; page?: boolean }) {
  const material = page ? 'canvas' : undefined;
  const sideways = useLandscapeUsers() && page;
  const queryClient = useQueryClient();
  const mutationKey = ['game-access-update', gameId] as const;
  const pending = useIsMutating({ mutationKey }) > 0;
  const users = useAccess(gameId, true);
  const update = useMutation({
    mutationKey,
    mutationFn: ({ email, access }: Pick<User, 'email' | 'access'>) =>
      api(`${accessPath(gameId)}/${encodeURIComponent(email)}`, { method: 'PUT', json: { access } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: gameAccessKey(gameId) }),
  });
  const withdraw = useMutation({
    mutationFn: (email: string) =>
      api(`/games/${encodeURIComponent(gameId)}/invited/${encodeURIComponent(email)}`, { method: 'DELETE' }),
    // Also after a refusal: the invitation may have been opened meanwhile.
    onSettled: () => queryClient.invalidateQueries({ queryKey: gameAccessKey(gameId) }),
  });
  const people = users.data?.users ?? [];
  const owner = people.find((user) => user.userId === ownerId);
  const members = people.filter((user) => user.userId !== null && user.userId !== ownerId);
  const invited = people.filter((user) => user.userId === null);
  /* Sideways the owner and the first people stand in the left column, as many as in the right one or one fewer. */
  const beside = sideways ? Math.max(0, Math.floor((members.length + 1) / 2) - 1) : 0;
  /* Their email waits unopened: nobody has an account or access to change yet (#3967). */
  const unopened = users.data?.invited ?? [];

  function accessRow(user: User) {
    const name = user.name || user.email;
    return (
      <GlassUserRow
        key={user.email}
        name={name}
        role={user.userId === null ? 'invited' : user.role}
        detail={ROLE_LABELS[user.role]}
        action={
          /* An administrator has every right on every game: there is nothing to set. */
          user.role === 'admin' ? undefined : (
            <div className="mf-seg">
              <GlassSegmented
                label={`${name} access`}
                tone="info"
                variant="flat"
                value={user.access}
                disabled={pending}
                options={ACCESS.map((option) => ({
                  ...option,
                  disabled: option.value === 'edit' && user.role === 'player',
                }))}
                onValueChange={(access) => update.mutate({ email: user.email, access: access as User['access'] })}
              />
            </div>
          )
        }
      />
    );
  }

  const ownerCard = owner ? (
    <GlassUserList label="Owner" material={material}>
      <GlassUserRow name={owner.name || owner.email} role="owner" detail="Owner" />
    </GlassUserList>
  ) : null;
  const rest = (
    <>
      {members.length > beside ? (
        <section>
          {sideways ? null : (
            <div className="mf-access-section">
              Users <GlassTag>{members.length}</GlassTag>
            </div>
          )}
          <GlassUserList label="Users" material={material}>
            {members.slice(beside).map(accessRow)}
          </GlassUserList>
        </section>
      ) : null}
      {invited.length + unopened.length > 0 ? (
        <section>
          <div className="mf-access-section">
            Invited <GlassTag>{invited.length + unopened.length}</GlassTag>
          </div>
          <GlassUserList label="Invited" material={material}>
            {invited.map(accessRow)}
            {unopened.map((email) => (
              <GlassUserRow
                key={email}
                name={email}
                role="invited"
                detail="Invited · Player"
                action={
                  <GlassButton
                    size="sm"
                    tone="ghost"
                    aria-label={`Cancel the invitation of ${email}`}
                    disabled={withdraw.isPending}
                    onClick={() => withdraw.mutate(email)}
                  >
                    Cancel
                  </GlassButton>
                }
              />
            ))}
          </GlassUserList>
        </section>
      ) : null}
      {users.isSuccess ? <InviteByEmail key={gameId} gameId={gameId} /> : null}
      {update.isError ? <p role="alert">Couldn’t change access.</p> : null}
      {withdraw.isError ? <p role="alert">Couldn’t cancel the invitation.</p> : null}
    </>
  );

  return (
    <>
      {users.isPending ? <p className="mf-note">Loading…</p> : null}
      {users.isError ? <p role="alert">Couldn’t load access.</p> : null}
      {users.isSuccess && people.length === 0 ? <p className="mf-note">No users.</p> : null}
      {sideways ? (
        <>
          <div>
            {ownerCard}
            {beside > 0 ? (
              <GlassUserList label="Users" material={material}>
                {members.slice(0, beside).map(accessRow)}
              </GlassUserList>
            ) : null}
          </div>
          <div>{rest}</div>
        </>
      ) : (
        <>
          {ownerCard}
          {rest}
        </>
      )}
    </>
  );
}

/** One tool's contents, used in place by the game select cog and the edit menu. */
export function GameTool({
  tool,
  game,
  settings,
  previewsOnly = false,
  onNavigate,
  onBack,
  onHead,
  page,
}: {
  /** Access fills the screen instead of a place in the menu. */
  page?: boolean;
  tool: ToolName;
  game: ToolGame;
  /** The Settings tool's rows come from the caller. */
  settings?: ReactNode;
  /** A player's Versions holds only the game's previews. */
  previewsOnly?: boolean;
  onNavigate?(): void;
  onBack?(): void;
  /** Versions shows its steps' names, and their way back, in the head of the panel around it. */
  onHead?(head: VersionsHead | undefined): void;
}) {
  if (tool === 'activity') return <ActivityTool gameId={game.id} onNavigate={onNavigate} />;
  if (tool === 'versions' && previewsOnly) return <PreviewsTool gameId={game.id} onNavigate={onNavigate} />;
  if (tool === 'versions') return <VersionsTool gameId={game.id} onNavigate={onNavigate} onHead={onHead} />;
  if (tool === 'forks') return <ForksTool gameId={game.id} onNavigate={onNavigate} onBack={onBack} />;
  if (tool === 'access') return <AccessTool gameId={game.id} ownerId={game.ownerId} page={page} />;
  return <>{settings}</>;
}
