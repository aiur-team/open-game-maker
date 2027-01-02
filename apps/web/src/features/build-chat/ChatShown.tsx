import { useEffect, useState } from 'react';
import { useStore } from 'zustand';

import type { OfferedShow, OfferedStep, Settable } from '@ogm/contracts/browser';

import { GlassButton } from '../../components/glass';
import { applyChange, type ChangeEditor } from '../editor/chat-change/apply';
import { changeLine, findSetting, valuesNow } from '../editor/chat-change/decide';
import { suggest, useShower, type Shower } from '../editor/chat-context/show-request';
import { LiveDid } from './ChatDid';
import { useChangeEditor } from './context-draft';
import type { GameConversationTurn } from './game-conversation-turns';
import type { settingsChanges } from './settings-change';
import './chat-shown.css';

type ShownProps = {
  turn: GameConversationTurn;
  settingsKey: string | undefined;
  changes: ReturnType<typeof settingsChanges>;
  /** The latest answer: what it suggests is marked on the settings themselves. */
  isLatest: boolean;
};

/**
 * What a reply points at, as buttons (prototypes/ui/editor-chat-shows, #4461). One opens a setting or a panel, or rings a
 * thing; one with a value also sets it, with Undo. Without an editor beside the chat there is nothing to open.
 */
export function ChatShown(props: ShownProps) {
  const shower = useShower(props.settingsKey);
  const editor = useChangeEditor(props.settingsKey);
  return shower && editor ? <Shown {...props} shower={shower} editor={editor} /> : null;
}

/** The step a press makes, from what the setting is now. Nothing where it has that value already, or where nothing can change. */
function stepFor(shown: OfferedShow, { controls, sessionStore }: ChangeEditor, now: unknown) {
  if (!('control' in shown) || shown.suggest === undefined || now === shown.suggest) return undefined;
  if (!findSetting(controls, shown.control) || sessionStore.getState().readOnly) return undefined;
  const step: OfferedStep = { control: shown.control, to: shown.suggest, label: shown.label, from: now as Settable };
  return step;
}

type Taken = { turn: GameConversationTurn; at: number };

function Shown({ turn, changes, isLatest, shower, editor }: ShownProps & { shower: Shower; editor: ChangeEditor }) {
  const doc = useStore(editor.sessionStore, (state) => state.doc);
  const [taken, setTaken] = useState<readonly Taken[]>([]);
  const shown = turn.show!.map((each) => ({ each, isThere: shower.has(each) }));
  useEffect(() => {
    if (!isLatest) return;
    const values = turn.show!.flatMap((each) =>
      'control' in each && each.suggest !== undefined ? [[each.control, each.suggest] as const] : [],
    );
    return suggest(Object.fromEntries(values));
  }, [isLatest, turn.show]);
  const nowOf = (each: OfferedShow) =>
    'control' in each ? valuesNow(editor.controls, doc, [{ control: each.control }])[0] : undefined;
  const press = async (each: OfferedShow, at: number) => {
    const step = stepFor(each, editor, nowOf(each));
    shower.show(each);
    const changed = step && (await applyChange(editor, [step], true).catch(() => undefined));
    if (!changed) return;
    const made: Taken = { at, turn: { ...turn, id: `${turn.id}/${at}`, change: [step], changed } };
    setTaken((before) => [...before.filter((other) => other.at !== at), made]);
  };
  return (
    <>
      <div className="build-chat-shown">
        {shown.map(({ each, isThere }, at) => {
          const step = isThere ? stepFor(each, editor, nowOf(each)) : undefined;
          const line = step && changeLine({ change: [step] }, { ...editor, doc });
          const [value] = line?.is === 'waiting' ? line.parts : [];
          return (
            <GlassButton
              key={at}
              size="sm"
              tone="ghost"
              material="canvas"
              disabled={!isThere}
              onClick={() => void press(each, at)}
            >
              <span>{each.label}</span>
              {value?.colour ? (
                <span
                  className="build-chat-swatch"
                  role="img"
                  aria-label={value.colour}
                  style={{ backgroundColor: value.colour }}
                />
              ) : (
                value && <b>{value.to}</b>
              )}
            </GlassButton>
          );
        })}
        {shown.some(({ isThere }) => !isThere) && <span className="off">Not there any more</span>}
      </div>
      {taken.map((each) => (
        <LiveDid key={each.at} turn={each.turn} changes={changes} editor={editor} />
      ))}
    </>
  );
}
