import { useEffect } from 'react';

import { GlassDevControl } from '../../../components/glass';
import { PanelButton } from '../settings/ButtonRow';
import { useEditorShell, type EditorShell } from '../shell/context';
import { discardPlay, endPlay, keepPlay, markPlay, playChanges } from './play-changes';

/** Tells the design's session when play begins and ends. A setting that closes with the play still saves into it. */
export function usePlayMark(store: EditorShell['sessionStore'], playing: boolean) {
  useEffect(() => (playing ? markPlay(store) : endPlay(store)), [store, playing]);
}

/** Discard and Keep, once the play has changed something. */
export function PlayAnswer() {
  const { editor, sessionStore } = useEditorShell();
  if (!playChanges(editor.session).length) return null;
  return (
    <>
      <PanelButton tone="ghost" disabled={editor.session.readOnly} onClick={() => void discardPlay(sessionStore)}>
        Discard
      </PanelButton>
      <PanelButton tone="go" onClick={() => keepPlay(sessionStore)}>
        Keep
      </PanelButton>
    </>
  );
}

/** The same in the gear, for who goes back to the editor without an answer. */
export function PlayAnswerRow() {
  const { editor } = useEditorShell();
  const changed = playChanges(editor.session).length;
  if (!changed) return null;
  return (
    <div className="set play-answer">
      <GlassDevControl label={`${changed} changed`} changed>
        <PlayAnswer />
      </GlassDevControl>
    </div>
  );
}
