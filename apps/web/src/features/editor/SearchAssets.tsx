import { useState } from 'react';

import { GlassBoardButton } from '../../components/glass';
import { EditorAssetBrowser } from './EditorAssetBrowser';
import { usePanelNavigation } from './panel-navigation';
import { EditorIcon, PanelTools, useEditorShell } from './shell';

/**
 * "Search assets" in the panel's header: the asset browser, opened at the open chip's kind of asset, such as
 * `['audio', 'music']`. What the creator selects there goes to the chat.
 */
export function SearchAssets({ path }: { path: readonly string[] }) {
  const { gameId, editor } = useEditorShell();
  const { openChat, chatDisabledReason } = usePanelNavigation();
  const [opener, setOpener] = useState<HTMLButtonElement>();
  const { onAttachAssets, agentEditDisabledReason } = editor;
  const close = () => setOpener(undefined);
  return (
    <>
      <PanelTools>
        <GlassBoardButton
          className="gb round"
          aria-label="Search assets"
          onClick={(event) => setOpener(event.currentTarget)}
        >
          <EditorIcon name="search" size={18} />
        </GlassBoardButton>
      </PanelTools>
      {opener && !editor.suspendEditorPortals ? (
        <EditorAssetBrowser
          label="Search assets"
          gameId={gameId}
          game={editor.game}
          opener={opener}
          initialPath={path}
          readOnly={editor.session.readOnly}
          onClose={close}
          onAttach={
            onAttachAssets && !agentEditDisabledReason && !chatDisabledReason
              ? (items) => {
                  onAttachAssets(items);
                  close();
                  openChat?.();
                }
              : undefined
          }
        />
      ) : null}
    </>
  );
}
