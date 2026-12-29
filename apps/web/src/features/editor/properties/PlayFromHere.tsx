import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { EditorIcon } from '../shell/icons';
import type { PlayFrom } from '../tools/play-from';

/** What Edit shows while nothing is selected (prototypes/ui/editor-properties, picture "nothing"). */
export function PlayFromHere({ from: { picking, busy, toggle } }: { from: PlayFrom }) {
  return (
    <div className="set">
      <ButtonRow>
        <PanelButton aria-pressed={picking} disabled={busy} onClick={toggle}>
          <EditorIcon name="play" size={18} />
          Play from here
        </PanelButton>
      </ButtonRow>
    </div>
  );
}
