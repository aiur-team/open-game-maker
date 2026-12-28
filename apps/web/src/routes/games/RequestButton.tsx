import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { gamePath, type GameCommand, type TasksPage } from '@ogm/contracts/browser';

import { GlassRequestButton } from '../../components/glass';
import { useGameCommands } from '../../features/commands-inbox/commands';
import { useWaitingCount } from '../../features/commands-inbox/drafts';
import { useCapability } from '../../lib/api/capability';
import { useSession } from '../../lib/api/session';

const NONE: GameCommand[] = [];

/** The requests the menu had already loaded when this game opened: the row then has its final shape on the first frame. */
function useKnownRequests(gameId: string): GameCommand[] {
  const { data: session } = useSession();
  const tasks = useQueryClient().getQueryData<TasksPage>(['tasks', session?.user.id, session?.session?.id])?.tasks;
  if (!session || !tasks) return NONE;
  return tasks
    .filter(({ identity, command }) => identity.source === 'game' && identity.game_id === gameId && !command.text_only)
    .map(({ command }) => command);
}

/**
 * GamesOpenRequest.dc.html, Kevin 2026-12-22: "if a game needs review, we can add a glowing orange button in line with
 * play, add background animated glow to draw attention". It opens the game's own review list, which answers each one.
 */
export function RequestButton({
  game,
  disabled,
  onInitialSettled,
  initialSelectionKey,
}: {
  game: { id: string; slug?: string | null; title: string };
  disabled?: boolean;
  onInitialSettled?(): void;
  initialSelectionKey?: string;
}) {
  const navigate = useNavigate();
  const creator = useCapability().data?.capability === 'creator';
  const { commands, data, accessDenied, isPending, isFetching } = useGameCommands(game.id);
  const known = useKnownRequests(game.id);
  /* A read that fails or takes too long is no answer: what the menu knows stays. A refusal is one. */
  const count = useWaitingCount(data || accessDenied ? commands : known);
  /* Requests that were not known on the first frame slide in, so Play and Edit give way instead of jumping. */
  const [late] = useState(count === 0);
  const notified = useRef<string | null>(null);
  useEffect(() => {
    const key = JSON.stringify([game.id, initialSelectionKey]);
    if (isPending || isFetching || notified.current === key) return;
    notified.current = key;
    onInitialSettled?.();
  }, [game.id, initialSelectionKey, isPending, isFetching, onInitialSettled]);

  if (count === 0) return null;
  /* The game's review list is a creator page; an admin without that role has the menu's list instead. */
  const list = creator ? `${gamePath(game.slug || game.id)}/review` : '/all?menu=reviews';
  return (
    <GlassRequestButton
      className={late ? 'games-request is-late' : 'games-request'}
      label={`${count} ${count === 1 ? 'review' : 'reviews'} waiting for ${game.title}`}
      disabled={disabled}
      onClick={() => void navigate(list)}
    />
  );
}
