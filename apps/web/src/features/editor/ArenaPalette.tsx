import { useSyncExternalStore, type ReactNode } from 'react';
import type { EditorAction, GameManifest } from '@ogm/contracts/browser';

import { GlassPane } from '../../components/glass';
import { GlassDevAction } from '../../components/glass/GlassDevPanel';
import { GlassEditorTile } from '../../components/glass/GlassEditorTile';

/** Spawn and clear stay game-owned operations. Their IDs are passed unchanged to the running game. */
export function isPaletteAction(action: EditorAction) {
  return (
    isClear(action) || action.id.split(/[.-]/u).includes('spawn') || /^(spawn|enemies)$/iu.test(action.group ?? '')
  );
}

function isClear(action: EditorAction) {
  return action.id.split(/[.-]/u).includes('clear');
}

function nameWithVisibleLabel(action: string, label: string) {
  return action.toLowerCase().includes(label.toLowerCase()) ? action : `${label}, ${action}`;
}

export function ArenaPalette({
  actions,
  palette,
  values,
  disabled,
  side,
  countAndPlacement,
  enemyAi,
  onAction,
}: {
  actions: readonly EditorAction[];
  palette: GameManifest['palette']['items'];
  values?: Readonly<Record<string, unknown>>;
  disabled: boolean;
  side: boolean;
  countAndPlacement?: ReactNode;
  enemyAi?: ReactNode;
  onAction(id: string): void;
}) {
  const spawn = actions.filter((action) => !isClear(action));
  const clear = actions.filter(isClear);
  const tiles = spawn.map((action) => {
    const prefab = action.id
      .split(/[.-]/u)
      .filter((part) => part !== 'spawn' && part !== 'enemy')
      .join('-');
    const count = values?.[action.id];
    const placed = typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : undefined;
    const item = palette.find(({ label, prefab: candidate }) => candidate === prefab || label === action.label);
    const label = item?.label ?? action.label;
    const name = nameWithVisibleLabel(action.label, label);
    return (
      <GlassEditorTile
        key={action.id}
        label={label}
        thumbnail={item?.thumbnail}
        count={placed}
        aria-label={placed === undefined ? name : `${name}, ${placed} placed`}
        disabled={disabled}
        onClick={() => onAction(action.id)}
      />
    );
  });
  const clearActions = clear.map((action) => {
    const count = values?.[action.id];
    const placed = typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
    let label = action.label;
    let name = action.label;
    if (placed !== undefined) {
      if (clear.length > 1) {
        label = `${action.label} (${placed})`;
        name = label;
      } else if (side) {
        label = String(placed);
        name = `${action.label}, ${placed} placed`;
      } else {
        label = `Clear ${placed}`;
        name = nameWithVisibleLabel(action.label, label);
      }
    }
    return (
      <GlassDevAction
        key={action.id}
        className="ogm-editor-palette-action"
        tone="danger"
        aria-label={name}
        disabled={disabled}
        onClick={() => onAction(action.id)}
      >
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
        </svg>
        {label}
      </GlassDevAction>
    );
  });

  if (side) {
    return (
      <GlassPane className="ogm-editor-palette-strip dev-arena-side" role="group" aria-label="Arena actions">
        {tiles}
        {clearActions}
      </GlassPane>
    );
  }
  return (
    <div className="dev-arena-quick" role="group" aria-label="Arena actions">
      {tiles.length > 0 && <div className="dev-arena-spawns">{tiles}</div>}
      {countAndPlacement}
      {(clearActions.length > 0 || enemyAi) && (
        <div className="dev-arena-action-row">
          {clearActions}
          {enemyAi}
        </div>
      )}
    </div>
  );
}

const arenaLandscape = '(orientation: landscape) and (max-height: 540px)';

export function useArenaLandscape() {
  return useSyncExternalStore(subscribeArenaLandscape, arenaLandscapeSnapshot, () => false);
}

function subscribeArenaLandscape(onChange: () => void) {
  const match = window.matchMedia?.(arenaLandscape);
  match?.addEventListener?.('change', onChange);
  return () => match?.removeEventListener?.('change', onChange);
}

function arenaLandscapeSnapshot() {
  return window.matchMedia?.(arenaLandscape).matches ?? false;
}
