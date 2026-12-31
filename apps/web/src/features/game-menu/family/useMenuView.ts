import { useState } from 'react';

import { toolLabel, type ToolGame, type ToolName } from './GameTools';
import type { VersionsHead } from './VersionsTool';

/** The page that is open inside the editor's menu, and what the panel's head says there. */
export function useMenuView(title: string) {
  const [view, setView] = useState<'more' | ToolName>();
  /* A step inside Versions names the panel, and Back leads from it to the list first. */
  const [head, setHead] = useState<VersionsHead>();
  return {
    view,
    setView,
    setHead,
    leaveView: head?.onBack ?? (() => setView(undefined)),
    panel: {
      title: head?.title ?? (view ? (view === 'more' ? 'More' : toolLabel(view)) : title),
      material: view === 'versions' ? ('canvas' as const) : undefined,
    },
  };
}

export function menuTools(game: ToolGame | undefined, settings: boolean): ToolName[] {
  const tools: ToolName[] = ['activity', 'versions', 'forks'];
  if (game?.canManageAccess) tools.push('access');
  if (game?.canEdit !== false) tools.push('assets');
  if (settings) tools.push('settings');
  return tools;
}
