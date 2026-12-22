import { useRef, useState, type ComponentProps } from 'react';
import { flushSync } from 'react-dom';

import { GlassBoardButton } from '../../../components/glass';
import { AssetPicksSheet } from '../AssetPicksSheet';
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
  onAttach: ComponentProps<typeof AssetPicksSheet>['onAttach'];
}) {
  const { gameId, editor } = useEditorShell();
  const card = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  return (
    // React hands the sheet's events to the drawer around its card, which folds with a swipe.
    <div className="ab-cell" ref={card} onPointerDown={(event) => event.stopPropagation()}>
      <GlassBoardButton className="tile ab-asset" aria-label="More from the catalogue" onClick={() => setOpen(true)}>
        <span className="im">
          <span className="more">
            <EditorIcon name="more" size={28} />
          </span>
        </span>
      </GlassBoardButton>
      {open && !editor.suspendEditorPortals ? (
        <AssetPicksSheet
          gameId={gameId}
          game={editor.game}
          initialPath={path}
          initialPacks={packs}
          initialScope="all"
          grab
          readOnly={editor.session.readOnly}
          onAttach={
            onAttach &&
            ((items) => {
              setOpen(false);
              onAttach(items);
            })
          }
          onClose={() => {
            // The card cannot take the focus while the sheet hides the editor.
            flushSync(() => setOpen(false));
            card.current?.querySelector('button')?.focus();
          }}
        />
      ) : null}
    </div>
  );
}
