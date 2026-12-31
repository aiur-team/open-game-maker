import { useEffect, useRef, useState } from 'react';

import { GlassBoardButton, GlassEditorAlbum, GlassEditorTrack } from '../../../components/glass';
import { useGoTo } from '../scenes/go-to';
import { sceneTitle } from '../scenes/scene-source';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { useEditorShell } from '../shell/context';
import { EditorIcon } from '../shell/icons';

/** As many scenarios as a list shows at first: a build can declare one for every slice an agent made. */
const SHOWN = 12;

type Moment = { label: string; scenario?: string };

/** The moments of the running build a creator can go to (issue 4453): the ones it names for people, or its scenarios. */
export function useMoments(): Moment[] {
  const { manifest } = useEditorShell().editor;
  return (
    manifest.editor?.moments ??
    (manifest.scenarios ?? []).map((scenario) => ({ scenario, label: sceneTitle(scenario.replace('/', ' ')) }))
  );
}

/** The row that opens the list. */
export function GoTo({ isBack, onOpen }: { isBack: boolean; onOpen(): void }) {
  const row = useFirstFocus(isBack);
  return (
    <div ref={row} className="host">
      <GlassBoardButton className="ogm-dev-control go" onClick={onOpen}>
        <span className="ogm-dev-control-label">Go to</span>
        <EditorIcon name="right" size={18} />
      </GlassBoardButton>
    </div>
  );
}

/** The keys and a controller go on from the first button of what has just taken the place of the last one. */
function useFirstFocus(wanted: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (wanted) ref.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [wanted]);
  return ref;
}

/** In the panel's place, from prototypes/ui/editor-time, picture "moments". A moment starts the game over, without a save. */
export function Moments({ moments, onClose }: { moments: readonly Moment[]; onClose(): void }) {
  const { manifest, editorSearch, arena } = useEditorShell().editor;
  const params = new URLSearchParams(editorSearch);
  const [now, scene] = [params.get('scenario') ?? undefined, params.get('scene')];
  const go = useGoTo();
  const [isWhole, setWhole] = useState(manifest.editor?.moments !== undefined || moments.length <= SHOWN);
  const root = useFirstFocus(true);
  const own: Moment = { label: 'My game' };
  return (
    <div ref={root} className="scr moments">
      <div className="ab-albums">
        <GlassEditorAlbum
          label="Go to"
          action={
            <GlassBoardButton className="gb round" aria-label="Close the list" onClick={onClose}>
              <EditorIcon name="close" size={18} />
            </GlassBoardButton>
          }
        >
          {[own, ...(isWhole ? moments : moments.slice(0, SHOWN))].map(({ label, scenario }) => (
            <GlassEditorTrack
              key={scenario ?? ''}
              name={label}
              current={scenario === now && scene === null}
              onOpen={() => {
                onClose();
                /* The game starts over, which ends a fight and with it Play. */
                if (arena?.playing) arena.leave();
                go(scenario === undefined ? {} : { scenario });
              }}
            />
          ))}
        </GlassEditorAlbum>
        {isWhole ? null : (
          <ButtonRow>
            <PanelButton tone="ghost" onClick={() => setWhole(true)}>
              All {moments.length}
            </PanelButton>
          </ButtonRow>
        )}
      </div>
    </div>
  );
}
