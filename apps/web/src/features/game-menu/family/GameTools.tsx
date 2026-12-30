import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import {
  GlassButton,
  GlassDialog,
  GlassField,
  GlassInput,
  GlassMenuItem,
  GlassOrb,
  GlassSegmented,
  GlassTag,
  GlassUserList,
  GlassUserRow,
} from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { api } from '../../../lib/api/client';
import { useSession } from '../../../lib/api/session';
import { adminKeys } from '../../../routes/admin/api';
import { ActivityTool } from './ActivityTool';
import { useActivity } from './useActivity';
import { ForksTool } from './ForksTool';
import { VersionsTool, type VersionsHead } from './VersionsTool';
import { VersionsWindow } from './VersionsWindow';
import { PreviewsTool } from './PreviewRows';
import { useLandscapeUsers } from '../../../routes/admin/glass-users-parts';
import { usePreviews } from '../../../routes/review/PreviewReviews';
import { AccessWindow } from './AccessWindow';
import './access-tool.css';
import './menu-family.css';

export type ToolName = 'activity' | 'versions' | 'forks' | 'access' | 'assets' | 'settings' | 'download' | 'source';

export type ToolGame = {
  id: string;
  ownerId: string;
  version?: string;
  canManageAccess?: boolean;
  canEdit?: boolean;
};

const TOOLS: Record<ToolName, { label: string; icon: string; color: string }> = {
  activity: { label: 'Activity', icon: 'activity', color: 'var(--purple-b)' },
  versions: { label: 'Versions', icon: 'versions', color: 'var(--green-b)' },
  forks: { label: 'Forks', icon: 'fork', color: 'var(--orange-b)' },
  access: { label: 'Access', icon: 'person', color: 'var(--blue-b)' },
  assets: { label: 'Assets', icon: 'assets', color: 'var(--yellow-b)' },
  settings: { label: 'Settings', icon: 'settings', color: 'var(--yellow-b)' },
  download: { label: 'Download', icon: 'download', color: 'var(--green-b)' },
  source: { label: 'Source & updates', icon: 'fork', color: 'var(--blue-b)' },
};
type User = {
  email: string;
  name: string | null;
  userId: string | null;
  role: 'player' | 'maker' | 'admin';
  access: 'hide' | 'play' | 'edit';
};
const accessPath = (gameId: string) => `/games/${encodeURIComponent(gameId)}/access`;
export const gameAccessKey = (gameId: string) => ['game-access', gameId] as const;
const useAccess = (gameId: string, enabled: boolean) =>
  useQuery({
    queryKey: gameAccessKey(gameId),
    queryFn: () => api<{ users: User[]; invited?: string[] }>(accessPath(gameId)),
    retry: false,
    enabled,
  });

/**
 * Activity, Versions, Forks, Access, Assets and (where the caller has them) Settings, as tiles with their current state.
 * Assets is a page of its own: its Back returns here and opens this grid again.
 */
export function GameToolTiles({
  game,
  tools,
  onOpen,
}: {
  game: ToolGame;
  tools: readonly ToolName[];
  onOpen(tool: ToolName): void;
}) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const openAssets = () => {
    // The editor stays loaded behind the page while its own search stays on the address.
    const gameSearch = pathname.startsWith('/g/') ? search : '';
    navigate(`/g/${encodeURIComponent(game.id)}/assets${gameSearch}`, { state: { from: `${pathname}${search}` } });
  };
  const activity = useActivity(game.id, tools.includes('activity'));
  const access = useAccess(game.id, game.canManageAccess === true);
  const working = activity.rows.filter((row) => row.state === 'work').length;
  const people = access.data?.users.length;
  const detail: Partial<Record<ToolName, string>> = {
    activity: working ? `${working} working` : undefined,
    versions: game.version ? `v${game.version}` : undefined,
    access: people === undefined ? undefined : people === 1 ? '1 person' : `${people} people`,
  };
  return (
    <div className="mf-tiles">
      {tools.map((tool) => (
        <GlassMenuItem
          key={tool}
          data-menu-tool={tool}
          className="mf-tile"
          onClick={() => (tool === 'assets' ? openAssets() : onOpen(tool))}
        >
          <span className="mf-tint" style={{ '--k': TOOLS[tool].color } as React.CSSProperties}>
            <Icon name={TOOLS[tool].icon} />
          </span>
          <span>
            {TOOLS[tool].label}
            {detail[tool] ? <small className="mf-sub">{detail[tool]}</small> : null}
          </span>
        </GlassMenuItem>
      ))}
    </div>
  );
}

export const toolLabel = (tool: ToolName) => TOOLS[tool].label;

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
              <GlassUserRow key={email} name={email} role="invited" detail="Invited · Player" />
            ))}
          </GlassUserList>
        </section>
      ) : null}
      {users.isSuccess ? <InviteByEmail key={gameId} gameId={gameId} /> : null}
      {update.isError ? <p role="alert">Couldn’t change access.</p> : null}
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

/**
 * The cog's expansion under a selected game: tiles, then the opened tool with Back in place. Versions opens in a window
 * over the list (#3956), Access on a page of its own (Access.dc.html).
 */
export function CogTools({
  game,
  onEscape,
  managementTools = true,
  showForks = false,
  onDownload,
  settings,
}: {
  game: ToolGame;
  onEscape(): void;
  managementTools?: boolean;
  showForks?: boolean;
  onDownload?(): void;
  settings?: ReactNode;
}) {
  const [tool, setTool] = useState<ToolName>();
  const navigate = useNavigate();
  const { data: session } = useSession();
  const source = useQuery({
    queryKey: ['external-source', session?.user.id, session?.session?.id, game.id],
    queryFn: () =>
      api<{ imported: boolean }>(`/games/${encodeURIComponent(game.id)}/external-source`, {
        expectedUserId: session?.user.id,
      }),
    enabled: managementTools && game.canManageAccess === true,
    retry: false,
  });
  const root = useRef<HTMLDivElement>(null);
  /* Anyone who may play the game sees its previews under Versions (Kevin 2026-12-17). */
  const playerPreviews = usePreviews(game.id, !managementTools && showForks).data?.previews?.length ?? 0;
  const tools: ToolName[] = managementTools
    ? ['activity', 'versions', 'forks']
    : showForks
      ? [...(playerPreviews > 0 ? (['versions'] as const) : []), 'forks']
      : [];
  if (managementTools && game.canManageAccess) tools.push('access');
  if (game.canEdit) tools.push('assets');
  if (settings) tools.push('settings');
  if (onDownload) tools.push('download');
  if (managementTools && game.canManageAccess && (source.isError || (source.isSuccess && source.data.imported)))
    tools.push('source');
  const activeTool = tool && tools.includes(tool) ? tool : undefined;
  /* Versions and Access lie over the list, so the tiles stay behind them. */
  const windowTool = activeTool === 'versions' || activeTool === 'access' ? activeTool : undefined;
  const windowWasOpen = useRef<ToolName>(undefined);
  useEffect(() => {
    if (tool && !activeTool) setTool(undefined);
    /* The window lies over the list, so neither opening nor closing it scrolls the page. */
    if (windowTool) {
      windowWasOpen.current = windowTool;
      return;
    }
    if (windowWasOpen.current) {
      const tile = root.current?.querySelector<HTMLElement>(`[data-menu-tool="${windowWasOpen.current}"]`);
      windowWasOpen.current = undefined;
      if (tile) {
        tile.focus({ preventScroll: true });
        return;
      }
    }
    if (activeTool !== 'forks') root.current?.querySelector('button')?.focus({ preventScroll: true });
    root.current?.scrollIntoView?.({ block: 'nearest' });
  }, [tool, activeTool, windowTool]);
  return (
    <div
      ref={root}
      className="mf mf-tool"
      onKeyDown={(event) => {
        // A dialog portalled out of the tool handles its own keys.
        if (event.key !== 'Escape' || !event.currentTarget.contains(event.target as Node)) return;
        event.preventDefault();
        event.stopPropagation();
        if (activeTool) setTool(undefined);
        else onEscape();
      }}
    >
      {activeTool && !windowTool ? (
        <>
          <div className="mf-tool-head">
            <GlassOrb size="sm" aria-label="Back" onClick={() => setTool(undefined)}>
              <Icon name="caretLeft" />
            </GlassOrb>
            <h3>{toolLabel(activeTool)}</h3>
          </div>
          <GameTool
            tool={activeTool}
            game={game}
            settings={settings}
            previewsOnly={!managementTools}
            onBack={() => setTool(undefined)}
          />
        </>
      ) : (
        <GameToolTiles
          game={game}
          tools={tools}
          onOpen={(next) =>
            next === 'download'
              ? onDownload?.()
              : next === 'source'
                ? navigate(`/all/game/${encodeURIComponent(game.id)}/source`)
                : setTool(next)
          }
        />
      )}
      {activeTool === 'versions' ? (
        <VersionsWindow onClose={() => setTool(undefined)}>
          {(onHead) => (
            <GameTool
              tool="versions"
              game={game}
              previewsOnly={!managementTools}
              onNavigate={() => setTool(undefined)}
              onHead={onHead}
            />
          )}
        </VersionsWindow>
      ) : null}
      {activeTool === 'access' ? (
        <AccessWindow onClose={() => setTool(undefined)}>
          <GameTool tool="access" game={game} page />
        </AccessWindow>
      ) : null}
    </div>
  );
}
