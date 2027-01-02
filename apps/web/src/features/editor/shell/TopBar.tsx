import { useId } from 'react';
import { Link, useLocation } from 'react-router';

import { GlassBoardButton, GlassWaitingDot, resourceWarning } from '../../../components/glass';
import { useEnergy } from '../../energy/api';
import { combinedReading } from '../../energy/resource-readings';
import type { EditorBar } from '../GameEditor';
import { ArenaCloseRetry } from '../ArenaCloseRetry';
import { songOf } from '../now-playing';
import { useWaitingScenes } from '../scenes/use-waiting-scenes';
import { useEditorShell } from './context';
import { EditorIcon } from './icons';

/**
 * The editor's top bar, from V2CellarArena.dc.html line 23 (Landscape and Desktop: one row). While the game runs from
 * the editor only the first row's Games, mode, Resources and Menu are left (V2PlacePlay). Menu is the app's own orb,
 * which sits over the bar's last space.
 */
export function TopBar({
  bar,
  collapsed,
  folded,
  onCollapse,
}: {
  bar: EditorBar;
  collapsed: boolean;
  /** The panel of the open category shows no rows now. */
  folded: boolean;
  onCollapse(collapsed: boolean): void;
}) {
  const { size, categories, playing, editor } = useEditorShell();
  const upright = size === 'portrait';
  const editing = !playing && categories.length > 0;
  const nav = editing ? <CategoryNav collapsed={collapsed} folded={folded} onCollapse={onCollapse} /> : null;
  const history = editing ? (
    <>
      <GlassBoardButton
        className="orb sm"
        aria-label="Undo"
        disabled={!editor.session.canUndo}
        onClick={() => editor.onUndo()}
      >
        <EditorIcon name="undo" size={20} />
      </GlassBoardButton>
      <GlassBoardButton
        className="orb sm"
        aria-label="Redo"
        disabled={!editor.session.canRedo}
        onClick={() => editor.onRedo()}
      >
        <EditorIcon name="redo" size={20} />
      </GlassBoardButton>
    </>
  ) : null;
  return (
    <>
      <div className="r">
        {bar.onBack ? (
          <GlassBoardButton
            className={size === 'landscape' ? 'orb sm' : 'orb'}
            aria-label="Games"
            onClick={() => bar.onBack?.()}
          >
            <EditorIcon name="games" size={20} />
          </GlassBoardButton>
        ) : null}
        {bar.onRetryArenaClose ? (
          <ArenaCloseRetry disabled={bar.disabled} onRetry={bar.onRetryArenaClose} />
        ) : (
          <div className="seg mode" role="group" aria-label="Mode">
            <GlassBoardButton aria-label="Play" aria-pressed={playing} disabled={bar.disabled} onClick={bar.onPlay}>
              <EditorIcon name="play" size={20} />
            </GlassBoardButton>
            <GlassBoardButton
              aria-label="Edit"
              aria-pressed={!playing}
              disabled={bar.disabled}
              onClick={() => {
                if (playing) bar.onEdit();
              }}
            >
              <EditorIcon name="edit-mode" size={20} />
            </GlassBoardButton>
          </div>
        )}
        {size === 'desktop' && bar.title ? <span className="nm">{bar.title}</span> : null}
        {upright ? null : nav}
        <div className="sp" />
        {upright ? null : history}
        <ResourcesLink />
        <span className="menu-space" aria-hidden="true" />
      </div>
      {upright && editing ? (
        <div className="r">
          {nav}
          <div className="sp" />
          {history}
        </div>
      ) : null}
      <output className="sr" aria-live="polite">
        {bar.saved}
      </output>
    </>
  );
}

/** One category needs no nav: its chips are enough. With the panel closed its tile is the way back to them. */
function CategoryNav({
  collapsed,
  folded,
  onCollapse,
}: {
  collapsed: boolean;
  folded: boolean;
  onCollapse(collapsed: boolean): void;
}) {
  const { categories, category, open, fold } = useEditorShell();
  const waits = useWaitingScenes();
  const mark = useId();
  if (categories.length < 2 && !folded) return null;
  const shown = (collapsed ? categories.filter((entry) => entry === category) : categories).map((entry) => ({
    ...entry,
    waiting: waits(entry),
  }));
  return (
    <nav className="catnav pane" data-editor-nav="top" aria-label="Categories">
      <div className="tiles-row">
        {shown.map(({ id, label, icon, screenshot, waiting }) => (
          <GlassBoardButton
            key={id}
            className={screenshot ? 'ctile shot' : 'ctile'}
            aria-label={label}
            aria-describedby={waiting ? `${mark}${id}` : undefined}
            aria-pressed={id === category?.id}
            onClick={() => {
              if (collapsed && categories.length > 1) return onCollapse(false);
              /* A closed panel comes back as it was. */
              if (!folded || id !== category?.id) open(id);
              fold(false);
            }}
          >
            {screenshot ? <img src={screenshot} alt="" /> : <EditorIcon name={icon} />}
            {folded || id !== category?.id ? <SongMark id={id} /> : null}
            {waiting ? <GlassWaitingDot id={`${mark}${id}`} label="A scene from an agent waits here" /> : null}
          </GlassBoardButton>
        ))}
      </div>
      <GlassBoardButton
        className="navx"
        aria-label={collapsed ? 'Show the categories' : 'Collapse the categories'}
        aria-expanded={!collapsed}
        onClick={() => onCollapse(!collapsed)}
      >
        <EditorIcon name={collapsed ? 'right' : 'left'} size={18} />
      </GlassBoardButton>
    </nav>
  );
}

/** Says that a song of this category plays in the game, where its row can't. */
function SongMark({ id }: { id: string }) {
  const shell = useEditorShell();
  const category = shell.categories.find((entry) => entry.id === id);
  const song = category && songOf(shell, category);
  return song === undefined ? null : (
    <span className="live" role="img" aria-label={`${song} is playing`}>
      <EditorIcon name="bars" size={12} stroke={3} />
    </span>
  );
}

/** Resources for this game. The address keeps its search, so the editor behind it stays the same one. */
function ResourcesLink() {
  const { gameId } = useEditorShell();
  const { search } = useLocation();
  const { minerals, gas, left } = combinedReading(useEnergy().data?.sources);
  const spoken = (value: number | null) => (value === null ? 'unknown' : `${value} percent`);
  return (
    <Link
      className={['res top48', resourceWarning(minerals, gas)].filter(Boolean).join(' ')}
      to={{ pathname: `/g/${encodeURIComponent(gameId)}/resources`, search }}
      aria-label={`Minerals ${spoken(minerals)}, Gas ${spoken(gas)}`}
    >
      {(minerals !== null || gas === null) && <img src="/resources/minerals.svg" alt="" />}
      {(gas !== null || minerals === null) && <img src="/resources/gas.svg" alt="" />}
      {left ?? '–'}
    </Link>
  );
}
