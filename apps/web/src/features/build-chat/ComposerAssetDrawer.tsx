import { AssetBrowser } from '../../components/asset-browser/AssetBrowser';
import { GlassDialog, GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import type { ChatAsset } from './asset-draft';
import './composer-assets.css';

export type ComposerAssetGame = { id: string; name: string; image?: string };

export function ComposerAssetDrawer({
  game,
  draftKey,
  onAttach,
  onClose,
  onUpload,
}: {
  game?: ComposerAssetGame;
  draftKey: string;
  onAttach(items: readonly ChatAsset[]): void;
  onClose(): void;
  onUpload?(): void;
}) {
  return (
    <GlassDialog
      title="Add assets"
      placement="bottom"
      closeOnBackdrop
      className="composer-asset-drawer"
      backdropClassName="composer-asset-drawer-scrim"
      onClose={onClose}
    >
      <div className="composer-asset-drawer-header">
        {onUpload && (
          <GlassOrb size="sm" className="composer-asset-upload" aria-label="Attach files" onClick={onUpload}>
            <Icon name="paperclip" />
          </GlassOrb>
        )}
        <span className="ogm-asset-drawer-grip" aria-hidden="true" />
        <GlassOrb size="sm" className="composer-asset-close" aria-label="Close asset browser" onClick={onClose}>
          <Icon name="close" />
        </GlassOrb>
      </div>
      <div className="composer-asset-drawer-browser">
        <AssetBrowser
          surface="drawer"
          game={game}
          reviewDraftKey={JSON.stringify([draftKey, game?.id ?? null])}
          onAttach={onAttach}
        />
      </div>
    </GlassDialog>
  );
}
