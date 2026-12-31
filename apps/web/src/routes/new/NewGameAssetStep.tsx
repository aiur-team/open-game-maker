import { NEW_GAME_KINDS } from '@ogm/contracts/browser';
import { useRef } from 'react';
import { AssetBrowser } from '../../components/asset-browser/AssetBrowser';
import { SelectionVoteContext } from '../../components/asset-browser/use-asset-selection';
import { useSearchText } from '../../components/asset-browser/use-search-text';
import { CatalogueSearch } from '../../components/glass';
import { CatalogueDetailScreen } from '../catalogue-detail/CatalogueDetailScreen';
import { newGameVisualRoot, NEW_GAME_VISUAL_KINDS, type StyleChoice } from './catalog';
import type { useNewGameAssetChoices } from './useNewGameAssetChoices';

const SOUND_ROOT = ['audio'];

export function NewGameAssetStep({
  sound,
  assets,
  selectedLook,
  path,
  onPathChange,
  previewId,
  onPreview,
}: {
  sound: boolean;
  assets: ReturnType<typeof useNewGameAssetChoices>;
  selectedLook?: StyleChoice;
  path?: readonly string[];
  onPathChange(path: readonly string[]): void;
  previewId?: string;
  onPreview(id?: string): void;
}) {
  const { query, field } = useSearchText();
  const browser = useRef<HTMLDivElement>(null);
  const root = sound ? SOUND_ROOT : newGameVisualRoot(selectedLook);
  return (
    <>
      <div
        className={sound ? 'new-asset-browser new-sound-browser' : 'new-asset-browser'}
        ref={browser}
        hidden={!!previewId}
      >
        {sound && <CatalogueSearch searchLabel="Search music and sound effects" {...field} />}
        <SelectionVoteContext.Provider
          value={sound ? [assets.soundVote, assets.setSoundVote] : [assets.assetVote, assets.setAssetVote]}
        >
          <AssetBrowser
            surface="newgame"
            use="in-game"
            initialPath={path ?? root}
            rootPath={root}
            starterPicks={!sound}
            onPathChange={onPathChange}
            query={sound ? query : ''}
            kinds={sound ? NEW_GAME_KINDS.sound : selectedLook && NEW_GAME_VISUAL_KINDS}
            audioLayout={sound || undefined}
            draft={{
              ratings: sound ? assets.soundRatings : assets.assetRatings,
              onRate: (items, vote, note) => assets.rate(sound, items, vote, note),
              locked: assets.reviewsLocked,
            }}
            initialSelection={sound ? assets.soundPicks : assets.assetPicks}
            onSelectionChange={sound ? assets.setSoundPicks : assets.setAssetPicks}
            onOpenAsset={(asset) => {
              for (const preview of browser.current?.querySelectorAll<HTMLMediaElement>('audio[src], video[src]') ?? [])
                preview.pause();
              onPreview(asset.id);
            }}
          />
        </SelectionVoteContext.Provider>
      </div>
      {previewId && (
        <CatalogueDetailScreen assetIdOverride={previewId} onBack={() => onPreview()} onSelectAsset={onPreview} />
      )}
    </>
  );
}
