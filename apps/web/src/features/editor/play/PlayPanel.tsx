import { useRef, useState, type PointerEvent, type ReactNode } from 'react';

import { editorControlSets } from '@ogm/contracts/browser';

import { GlassBoardButton } from '../../../components/glass';
import { FocusZone } from '../../../lib/input';
import { EDITOR_FOCUS_ZONES } from '../focus';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { CompareButton, useCompare } from '../settings/compare';
import { hasInput } from '../settings/control-inputs';
import { goAcross, keepInputKeys } from '../settings/keys';
import { ListProblems, SettingRows } from '../settings/SettingsList';
import { TestRow, testRows } from '../settings/TestRows';
import { useEditorShell } from '../shell/context';
import { EditorIcon } from '../shell/icons';
import { usePanelHeight } from '../shell/panel-height';
import { useEditorControls } from '../shell/use-controls';
import { useAgain } from './again';
import { GoTo, Moments, useMoments } from './Moments';
import { PlayAnswer } from './PlayAnswer';
import { usePlayTime } from './time';
import { PauseButton, TimeRow } from './TimeRow';
import './play-panel.css';

/** What the game chose for the panel, as far as the running build and this play can do it. */
function usePlayParts() {
  const { editor } = useEditorShell();
  const { manifest, frame, arena } = editor;
  const ids = manifest.editor?.play ?? [];
  const list = useEditorControls(ids);
  const compare = useCompare(list);
  /* Online the rules are the same for everyone, and the arena is where a fight has switches. */
  const alone = arena?.available === true;
  const tests = alone && arena.playing ? testRows(arena) : [];
  const actions =
    alone && frame?.supports?.('action')
      ? (manifest.editorCategories ?? []).flatMap(editorControlSets).flatMap((set) => set.actions ?? [])
      : [];
  const rows = ids.flatMap((id): { id: string; row: ReactNode }[] => {
    const contexts = list.contexts.filter(({ control }) => control.id === id && hasInput(control));
    const test = tests.find((value) => value.id === id);
    if (contexts.length)
      return [{ id, row: <SettingRows list={list} contexts={contexts} compared={compare.compared} /> }];
    return test ? [{ id, row: <TestRow value={test} /> }] : [];
  });
  type Button = { id: string; label: string; disabled: boolean; act(): void };
  const buttons = ids.flatMap((id): Button[] => {
    const action = actions.find((declared) => declared.id === id);
    return action ? [{ id, label: action.label, disabled: false, act: () => void frame?.editorAction?.(id) }] : [];
  });
  /* The fight's own button, beside those of the game. */
  if (alone && arena.playing && (rows.length || buttons.length)) {
    const disabled = arena.pending > 0 || arena.recoveryRequired;
    buttons.push({ id: 'clear', label: 'Clear all', disabled, act: arena.clear });
  }
  /* In a room, one player would see another game than the others. */
  return { list, rows, buttons, alone, compare: alone && !compare.disabled ? compare : undefined };
}

/**
 * The settings and buttons a game offers while its creator plays (`manifest.editor.play`), from
 * prototypes/ui/editor-play-panel, and the speed of the test: round buttons until it is opened, then the panel's own place without its crumbs,
 * chips and gear.
 */
export function PlayPanel({ collapsed, onCollapse }: { collapsed: boolean; onCollapse(collapsed: boolean): void }) {
  const { size, editor } = useEditorShell();
  const { arena } = editor;
  const { list, rows, buttons, alone, compare } = usePlayParts();
  const moments = useMoments();
  const goesTo = alone && moments.length > 0;
  /* undefined until the list was open once: closing it goes back to its row. */
  const [choosing, setChoosing] = useState<boolean>();
  const isPaused = useRef(false);
  const focusGame = () => editor.frame?.focusGame?.();
  const again = useAgain(alone, () => isPaused.current || focusGame());
  const hasParts = rows.length > 0 || buttons.length > 0 || goesTo || (again !== undefined && !arena?.playing);
  const time = usePlayTime(editor.frame, alone && hasParts);
  isPaused.current = time?.paused === true;
  const height = usePanelHeight({ folded: collapsed, onFold: () => onCollapse(true) });
  if (!hasParts) return null;
  if (collapsed)
    return (
      <FocusZone id={EDITOR_FOCUS_ZONES.palette}>
        <div className="playfold" onKeyDown={goAcross}>
          {time ? <PauseButton time={time} className="orb" onGoOn={focusGame} /> : null}
          <GlassBoardButton
            className="orb"
            aria-label="Play settings"
            aria-expanded={false}
            onClick={() => onCollapse(false)}
          >
            <EditorIcon name="sliders" size={22} />
          </GlassBoardButton>
        </div>
      </FocusZone>
    );
  const portrait = size === 'portrait';
  const pairs = buttons.flatMap((_, index) => (index % 2 ? [] : [buttons.slice(index, index + 2)]));
  return (
    <FocusZone id={EDITOR_FOCUS_ZONES.palette} className={portrait ? 'stack' : undefined}>
      <section
        className={`pane strong play ${portrait ? 'drawer' : 'rp'}`}
        data-editor-nav={portrait ? 'bottom' : 'right'}
        aria-label="Play settings"
        {...(portrait ? height : {})}
        onPointerDownCapture={(event) => backToGame(event, () => isPaused.current || focusGame())}
      >
        {portrait ? <div className="grab" aria-hidden="true" /> : null}
        {goesTo && choosing ? (
          <Moments moments={moments} onClose={() => setChoosing(false)} />
        ) : (
          <>
            <div className="playhead" onKeyDown={goAcross}>
              <PlayAnswer />
              <GlassBoardButton
                className="gb round"
                aria-label="Fold the play settings"
                aria-expanded={true}
                onClick={() => onCollapse(true)}
              >
                <EditorIcon name={portrait ? 'down' : 'right'} size={18} />
              </GlassBoardButton>
            </div>
            <TimeRow time={time} again={again} onGoOn={focusGame} />
            <div className="scr">
              <div className="set" onKeyDown={keepInputKeys}>
                <ListProblems list={list} />
                {rows.map(({ id, row }) => (
                  <div className="host" key={id}>
                    {row}
                  </div>
                ))}
                {pairs.map((pair) => (
                  <ButtonRow key={pair[0]!.id}>
                    {pair.map(({ id, label, disabled, act }) => (
                      <PanelButton key={id} tone="ghost" disabled={disabled} onClick={act}>
                        {label}
                      </PanelButton>
                    ))}
                  </ButtonRow>
                ))}
                {compare ? (
                  <ButtonRow>
                    <CompareButton compare={compare} />
                  </ButtonRow>
                ) : null}
                {goesTo ? <GoTo isBack={choosing === false} onOpen={() => setChoosing(true)} /> : null}
              </div>
            </div>
          </>
        )}
      </section>
    </FocusZone>
  );
}

/** After a finger or the mouse, the keys belong to the game again, unless it stands still. A field that is typed in keeps them. */
function backToGame({ pointerId }: PointerEvent, focus: () => void) {
  const typed = 'textarea, select, input:not([type="range"], [type="checkbox"], [type="radio"])';
  const end = (event: globalThis.PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    window.removeEventListener('pointerup', end, true);
    window.removeEventListener('pointercancel', end, true);
    /* The click comes first: it still needs what it began on. */
    setTimeout(() => document.activeElement?.matches(typed) || focus());
  };
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
}
