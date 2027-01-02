import { useState } from 'react';
import { useStore } from 'zustand';

import { isThingStep, type ChangedValue, type DesignDoc, type OfferedStep } from '@ogm/contracts/browser';

import { CatalogueIcon, GlassButton, GlassChatMessage, GlassChatStep } from '../../components/glass';
import { canUndo, type ChangeEditor } from '../editor/chat-change/apply';
import { beforeNumber, changeLine, type LinePart } from '../editor/chat-change/decide';
import { refusalLine } from './chat-work';
import { chatLimitLine } from './composer-errors';
import { useChangeEditor } from './context-draft';
import type { GameConversationTurn } from './game-conversation-turns';
import type { settingsChanges } from './settings-change';
import { ThingDid } from './ThingDid';
import { needsChatConfirmation } from './useChatConfirmation';

type Changes = ReturnType<typeof settingsChanges>;
type DidProps = {
  turn: GameConversationTurn;
  changes: Changes;
  /** Runs a send, with the sign-in it may need first. Without it nothing here becomes a task. */
  start?(work: () => Promise<void>): Promise<void>;
};

/** The settings a reply changed, or would change with a press. */
export function ChatDid({ settingsKey, ...props }: DidProps & { settingsKey: string | undefined }) {
  const editor = useChangeEditor(settingsKey);
  const { turn } = props;
  /* A message that no setting could do and that a press made a task has only the task's line. */
  if (!turn.change || turn.changing || (!turn.change.length && turn.changed)) return null;
  if (turn.change.some(isThingStep)) return <ThingDid turn={turn} changes={props.changes} editor={editor} />;
  return editor ? <LiveDid {...props} editor={editor} /> : <Did {...props} />;
}

export function LiveDid({ editor, ...props }: DidProps & { editor: ChangeEditor }) {
  const doc = useStore(editor.sessionStore, (state) => state.doc);
  const readOnly = useStore(editor.sessionStore, (state) => state.readOnly);
  const hasUndo = canUndo(editor, (props.turn.changed ?? []) as ChangedValue[]);
  return (
    <Did
      {...props}
      open={{ controls: editor.controls, next: editor.next, doc }}
      readOnly={readOnly}
      hasUndo={hasUndo}
    />
  );
}

function Did({
  turn,
  changes,
  start,
  open,
  readOnly = false,
  hasUndo = false,
}: DidProps & {
  open?: Pick<ChangeEditor, 'controls' | 'next'> & { doc: DesignDoc };
  readOnly?: boolean;
  hasUndo?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const line = changeLine({ change: turn.change as OfferedStep[], changed: turn.changed as ChangedValue[] }, open);
  const run = (work: () => Promise<void>) => () => {
    setBusy(true);
    setFailure(undefined);
    void work()
      .catch((error: unknown) => {
        /* The person closed the sign-in. */
        if (!needsChatConfirmation(error)) setFailure(chatLimitLine(error) ?? refusalLine('start_failed'));
      })
      .finally(() => setBusy(false));
  };
  const failed = failure && (
    <GlassChatMessage tone="agent" role="alert">
      {failure}
    </GlassChatMessage>
  );
  const task =
    turn.proposal || !start ? null : (
      <GlassButton size="sm" disabled={busy} onClick={run(() => start(() => changes.makeTask(turn)))}>
        Make it a task
      </GlassButton>
    );
  if (line.is === 'waiting' || line.is === 'unfit')
    return (
      <>
        <div className="build-chat-did">
          <GlassChatMessage tone="system">Not changed yet</GlassChatMessage>
          {line.is === 'unfit' ? task : null}
          {line.is === 'waiting' && line.parts.length > 0 && (
            <GlassButton size="sm" disabled={busy || readOnly} onClick={run(() => changes.press(turn))}>
              <Parts parts={line.parts.map((part) => ({ ...part, from: undefined, when: undefined }))} />
            </GlassButton>
          )}
        </div>
        {failed}
      </>
    );
  if (line.is === 'end')
    return (
      <div className="build-chat-did">
        <GlassChatMessage tone="system">
          <Parts parts={line.parts} join=" is already " />
        </GlassChatMessage>
      </div>
    );
  return (
    <>
      <div className="build-chat-did">
        <GlassChatStep state="done">
          <span>{line.is === 'undone' ? 'Undone' : <Parts parts={line.parts} />}</span>
        </GlassChatStep>
        {line.is === 'undone' && task}
        {line.is === 'changed' && hasUndo && (
          <GlassButton size="sm" disabled={busy || readOnly} onClick={run(() => changes.undo(turn))}>
            Undo
          </GlassButton>
        )}
        {line.is === 'later' && open && <span className="build-chat-did-later">Changed since</span>}
      </div>
      {failed}
    </>
  );
}

const isNumber = (words: string) => /^[\d-]/u.test(words);

/** "Speed 3 → 3.5", "Weather: Rain", or a colour with its swatch. */
function Parts({ parts, join }: { parts: readonly LinePart[]; join?: string }) {
  return parts.map(({ label, from, to, colour, tied, when }, index) => (
    <span key={label + index}>
      {index ? ', ' : ''}
      {tied && 'and with it '}
      {join === undefined && (from !== undefined || isNumber(to)) ? beforeNumber(label) : label}
      {join ?? (from === undefined ? (colour || !isNumber(to) ? ': ' : ' ') : ` ${from} → `)}
      {colour ? (
        <span className="build-chat-swatch" role="img" aria-label={colour} style={{ backgroundColor: colour }} />
      ) : (
        to
      )}
      {when && join === undefined && ` (${when})`}
    </span>
  ));
}

/** The work a turn started, and how it ended. Its line opens it. */
export function TurnWork({
  started,
  result,
  isDone,
  onOpen,
}: {
  started?: string;
  result?: string;
  isDone: boolean;
  onOpen?(): void;
}) {
  if (started !== undefined)
    return (
      <GlassChatStep state="working" className="build-chat-row step" onOpen={onOpen}>
        <span>
          This needs building. Started: {started}
          {onOpen && <CatalogueIcon name="chevronRight" size={14} />}
        </span>
      </GlassChatStep>
    );
  if (!result) return null;
  return isDone && onOpen ? (
    <GlassChatStep state="done" className="build-chat-row step" onOpen={onOpen}>
      {result}
    </GlassChatStep>
  ) : (
    <GlassChatMessage tone="agent" className="build-chat-row text agent">
      <p>{result}</p>
    </GlassChatMessage>
  );
}
