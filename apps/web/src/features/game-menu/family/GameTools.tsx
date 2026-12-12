import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import {
  GlassMenuItem,
  GlassOrb,
  GlassSegmented,
  GlassTag,
  GlassUserList,
  GlassUserRow,
} from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { api } from '../../../lib/api/client';
import { ActivityTool } from './ActivityTool';
import { useActivity } from './useActivity';
import { VariantsTool } from './VariantsTool';
import { VersionsTool } from './VersionsTool';
import './access-tool.css';
import './menu-family.css';

export type ToolName = 'activity' | 'versions' | 'variants' | 'access' | 'settings';

export type ToolGame = {
  id: string;
  ownerId: string;
  version?: string;
  canManageAccess?: boolean;
};

const TOOLS: Record<ToolName, { label: string; icon: string; color: string }> = {
  activity: { label: 'Activity', icon: 'activity', color: 'var(--purple-b)' },
  versions: { label: 'Versions', icon: 'versions', color: 'var(--green-b)' },
  variants: { label: 'Variants', icon: 'fork', color: 'var(--orange-b)' },
  access: { label: 'Access', icon: 'person', color: 'var(--blue-b)' },
  settings: { label: 'Settings', icon: 'settings', color: 'var(--yellow-b)' },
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
    queryFn: () => api<{ users: User[] }>(accessPath(gameId)),
    retry: false,
    enabled,
  });

/** Activity, Versions, Variants, Access and (where the caller has them) Settings, as tiles with their current state. */
export function GameToolTiles({
  game,
  tools,
  onOpen,
}: {
  game: ToolGame;
  tools: readonly ToolName[];
  onOpen(tool: ToolName): void;
}) {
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
        <GlassMenuItem key={tool} className="mf-tile" onClick={() => onOpen(tool)}>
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
  { value: 'hide', icon: 'eyeOff', label: 'Hide' },
  { value: 'play', icon: 'play', label: 'Play' },
  { value: 'edit', icon: 'edit', label: 'Edit' },
] as const;
const ROLE_LABELS: Record<User['role'], string> = { admin: 'Admin', maker: 'Maker', player: 'Player' };

function AccessTool({ gameId, ownerId }: { gameId: string; ownerId: string }) {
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

  function accessRow(user: User) {
    const name = user.name || user.email;
    return (
      <GlassUserRow
        key={user.email}
        name={name}
        role={user.userId === null ? 'invited' : user.role}
        detail={ROLE_LABELS[user.role]}
        action={
          <div className="mf-seg">
            <GlassSegmented
              label={`${name} access`}
              value={user.access}
              disabled={pending}
              options={ACCESS.map((option) => ({
                value: option.value,
                label: <Icon name={option.icon} />,
                ariaLabel: option.label,
                disabled: option.value === 'edit' && user.role === 'player',
              }))}
              onValueChange={(access) => update.mutate({ email: user.email, access: access as User['access'] })}
            />
          </div>
        }
      />
    );
  }

  return (
    <>
      {users.isPending ? <p className="mf-note">Loading…</p> : null}
      {users.isError ? <p role="alert">Couldn’t load access.</p> : null}
      {users.isSuccess && people.length === 0 ? <p className="mf-note">No users.</p> : null}
      {owner ? (
        <GlassUserList label="Owner">
          <GlassUserRow name={owner.name || owner.email} role="owner" detail="Owner" />
        </GlassUserList>
      ) : null}
      {members.length > 0 ? (
        <section>
          <div className="mf-access-section">
            Users <GlassTag>{members.length}</GlassTag>
          </div>
          <GlassUserList label="Users">{members.map(accessRow)}</GlassUserList>
        </section>
      ) : null}
      {invited.length > 0 ? (
        <section>
          <div className="mf-access-section">
            Invited <GlassTag>{invited.length}</GlassTag>
          </div>
          <GlassUserList label="Invited">{invited.map(accessRow)}</GlassUserList>
        </section>
      ) : null}
      {update.isError ? <p role="alert">Couldn’t change access.</p> : null}
    </>
  );
}

/** One tool's contents, used in place by the game select cog and the edit menu. */
export function GameTool({
  tool,
  game,
  settings,
  onNavigate,
}: {
  tool: ToolName;
  game: ToolGame;
  /** The Settings tool's rows come from the caller. */
  settings?: ReactNode;
  onNavigate?(): void;
}) {
  if (tool === 'activity') return <ActivityTool gameId={game.id} onNavigate={onNavigate} />;
  if (tool === 'versions') return <VersionsTool gameId={game.id} onNavigate={onNavigate} />;
  if (tool === 'variants') return <VariantsTool gameId={game.id} onNavigate={onNavigate} />;
  if (tool === 'access') return <AccessTool gameId={game.id} ownerId={game.ownerId} />;
  return <>{settings}</>;
}

/** The cog's expansion under a selected game: tiles, then the opened tool with Back, all in place. */
export function CogTools({
  game,
  onEscape,
  managementTools = true,
  settings,
}: {
  game: ToolGame;
  onEscape(): void;
  managementTools?: boolean;
  settings?: ReactNode;
}) {
  const [tool, setTool] = useState<ToolName>();
  const root = useRef<HTMLDivElement>(null);
  const tools: ToolName[] = managementTools ? ['activity', 'versions', 'variants'] : [];
  if (managementTools && game.canManageAccess) tools.push('access');
  if (settings) tools.push('settings');
  const activeTool = tool && tools.includes(tool) ? tool : undefined;
  useEffect(() => {
    if (tool && !activeTool) setTool(undefined);
    root.current?.querySelector('button')?.focus({ preventScroll: true });
    root.current?.scrollIntoView?.({ block: 'nearest' });
  }, [tool, activeTool]);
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
      {activeTool ? (
        <>
          <div className="mf-tool-head">
            <GlassOrb size="sm" aria-label="Back" onClick={() => setTool(undefined)}>
              <Icon name="caretLeft" />
            </GlassOrb>
            <h3>{toolLabel(activeTool)}</h3>
          </div>
          <GameTool tool={activeTool} game={game} settings={settings} />
        </>
      ) : (
        <GameToolTiles game={game} tools={tools} onOpen={setTool} />
      )}
    </div>
  );
}
