import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { GameTool } from '../../../app/windows';
import { GlassMenuItem, GlassOrb } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { api } from '../../../lib/api/client';
import { useSession } from '../../../lib/api/session';
import { usePreviews } from '../../../routes/review/previews';
import { AccessWindow } from './AccessWindow';
import { useAccess } from './game-access';
import { useActivity } from './useActivity';
import { VersionsWindow } from './VersionsWindow';
import './menu-family.css';
import './access-tool.css';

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
  // Queued work is not working: the menu counts as Activity does (#5184).
  const working = activity.rows.filter((row) => row.state === 'work' && !activity.queued.has(row.key)).length;
  /* Who can open the game: someone hidden is in the list, where they can be let in again (#5261). */
  const people = access.data?.users.filter((user) => user.access !== 'hide').length;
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
