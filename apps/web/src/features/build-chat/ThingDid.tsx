import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import type { ChangedThings, OfferedThingStep } from '@ogm/contracts/browser';

import { GlassButton, GlassChatMessage, GlassChatStep, GlassPictureChoice } from '../../components/glass';
import type { ChangeEditor } from '../editor/chat-change/apply';
import type { GameConversationTurn } from './game-conversation-turns';
import type { settingsChanges } from './settings-change';

/** "Imp: ■", "Imp health → 8", "Removed 3: Imp", with what stayed as it was. */
export function thingLine({ label }: OfferedThingStep, { did, ids, field, to, kept = [] }: ChangedThings) {
  const stayed = kept.length
    ? `, ${kept.length} kept (${did === 'remove' || did === 'move' ? 'locked' : `no ${field ?? 'such value'}`})`
    : '';
  if (did === 'remove') return { words: `Removed ${ids.length === 1 ? label : `${ids.length}: ${label}`}${stayed}` };
  if (did === 'move' && !ids.length) return { words: `Not moved${stayed}` };
  if (did === 'move') return { words: `Moved ${kept.length ? ids.length : label}${stayed}` };
  if (did === 'copy') return { words: `Copied ${label}` };
  if (did === 'look') return { words: `${label}: `, colour: typeof to === 'string' ? to : undefined, stayed };
  return { words: `${label} ${field}${to === undefined ? ' changed' : ` → ${String(to)}`}${stayed}` };
}

type DidProps = {
  turn: GameConversationTurn;
  changes: ReturnType<typeof settingsChanges>;
  editor?: ChangeEditor;
};

/**
 * "Which one?" for a step that never guesses: the existing picker with the things they could mean, or only the words
 * when their names do not tell them apart. A tap there or on the thing in the canvas finishes it; Escape drops it.
 */
function WhichOne({ turn, changes, editor }: Required<DidProps>) {
  const [dropped, setDropped] = useState(false);
  const options = changes.whichOne(turn);
  const { kind } = (turn.change![0] as OfferedThingStep).who as { ask: true; kind?: string };
  useEffect(() => {
    if (dropped) return;
    const before = JSON.stringify(editor.things?.().selection ?? []);
    const stop = editor.sessionStore.subscribe(() => {
      const things = editor.things?.();
      const [id, ...more] = things?.selection ?? [];
      if (id === undefined || more.length || JSON.stringify([id]) === before) return;
      if (kind === undefined || things?.thing(id)?.kind === kind) void changes.choose(turn, id);
    });
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && setDropped(true);
    document.addEventListener('keydown', escape);
    return () => {
      stop();
      document.removeEventListener('keydown', escape);
    };
  }, [dropped, editor, kind, changes, turn]);
  if (dropped)
    return (
      <div className="build-chat-did">
        <GlassChatMessage tone="system">Not changed</GlassChatMessage>
      </div>
    );
  return (
    <article className="build-chat-row command" aria-labelledby={`which-${turn.id}`}>
      <p id={`which-${turn.id}`}>{options.length ? 'Which one?' : 'Which one? Tap it.'}</p>
      {options.length > 0 && (
        <div className="build-chat-options">
          {options.map(({ id, label }, index) => (
            <GlassPictureChoice
              key={id}
              letter={String.fromCharCode(65 + index)}
              label={label}
              onClick={() => void changes.choose(turn, id)}
              style={{ minHeight: '64px' }}
            />
          ))}
        </div>
      )}
    </article>
  );
}

/** What a step for placed things did, with the top bar's Undo while it is the last step (#4482). */
export function ThingDid({ turn, changes, editor }: DidProps) {
  const [undone, setUndone] = useState(false);
  const history = editor?.history;
  const watch = useCallback((listener: () => void) => changes.watchThings(history, listener), [changes, history]);
  const canUndo = useSyncExternalStore(watch, () => changes.canUndoThings(turn));
  const step = turn.change![0] as OfferedThingStep;
  const did = turn.changed?.[0];
  if ((!did || !('did' in did)) && step.who && 'ask' in step.who && editor)
    return <WhichOne turn={turn} changes={changes} editor={editor} />;
  if (!did || !('did' in did))
    return (
      <div className="build-chat-did">
        <GlassChatMessage tone="system">Not changed yet</GlassChatMessage>
      </div>
    );
  const { words, colour, stayed } = thingLine(step, did);
  return (
    <div className="build-chat-did">
      <GlassChatStep state="done">
        <span>
          {undone ? (
            'Undone'
          ) : (
            <>
              {words}
              {colour ? (
                <span
                  className="build-chat-swatch"
                  role="img"
                  aria-label={colour}
                  style={{ backgroundColor: colour }}
                />
              ) : (
                did.did === 'look' && 'its own colour'
              )}
              {stayed}
            </>
          )}
        </span>
      </GlassChatStep>
      {!undone && canUndo && (
        <GlassButton size="sm" onClick={() => void changes.undoThings(turn).then(setUndone)}>
          Undo
        </GlassButton>
      )}
    </div>
  );
}
