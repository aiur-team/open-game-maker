import { useState, type ComponentProps } from 'react';

import { GlassBoardButton } from '../../../components/glass';
import { EditorAssetBrowser } from '../EditorAssetBrowser';
import { EditorIcon, useEditorShell } from '../shell';

/**
 * The last card of a chip with a catalogue: the shared browser with every asset there, to approve for the game or to ask
 * about. It starts on the packs in the game's asset scope, because an asset from any other pack never gets a card.
 */
export function MoreAssets({
  path,
  packs,
  onAttach,
}: {
  path?: readonly string[];
  packs?: readonly string[];
  onAttach: ComponentProps<typeof EditorAssetBrowser>['onAttach'];
}) {
  const { gameId, editor } = useEditorShell();
  const [opener, setOpener] = useState<HTMLButtonElement>();
  const close = () => setOpener(undefined);
  return (
    // React hands the sheet's events to the drawer around its card, which folds with a swipe.
    <div className="ab-cell" onPointerDown={(event) => event.stopPropagation()}>
      <GlassBoardButton
        className="tile ab-asset"
        aria-label="More from the catalogue"
        onClick={(event) => setOpener(event.currentTarget)}
      >
        <span className="im">
          <span className="more">
            <EditorIcon name="more" size={28} />
          </span>
        </span>
      </GlassBoardButton>
      {opener && !editor.suspendEditorPortals ? (
        <EditorAssetBrowser
          label="Add assets"
          gameId={gameId}
          game={editor.game}
          opener={opener}
          initialPath={path}
          initialPacks={packs}
          initialScope="all"
          grab
          readOnly={editor.session.readOnly}
          onAttach={
            onAttach &&
            ((items) => {
              close();
              onAttach(items);
            })
          }
          onClose={close}
        />
      ) : null}
    </div>
  );
}
