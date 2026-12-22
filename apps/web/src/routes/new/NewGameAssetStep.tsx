import { useEffect, useRef, useState } from 'react';
import { AssetBrowser } from '../../components/asset-browser/AssetBrowser';
import { SelectionVoteContext } from '../../components/asset-browser/use-asset-selection';
import { CatalogueSearch } from '../../components/glass';
import { CatalogueDetailScreen } from '../catalogue-detail/CatalogueDetailScreen';
import { newGameVisualRoot, NEW_GAME_VISUAL_KINDS, type StyleChoice } from './catalog';
import type { useNewGameAssetChoices } from './useNewGameAssetChoices';

const SOUND_KINDS = ['music', 'sfx'];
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
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const browser = useRef<HTMLDivElement>(null);
  const root = sound ? SOUND_ROOT : newGameVisualRoot(selectedLook);
  useEffect(() => {
    const timeout = window.setTimeout(() => setQuery(search), 250);
    return () => window.clearTimeout(timeout);
  }, [search]);
  return (
    <>
      <div
        className={sound ? 'new-asset-browser new-sound-browser' : 'new-asset-browser'}
        ref={browser}
        hidden={!!previewId}
      >
        {sound && <CatalogueSearch searchLabel="Search music and sound effects" value={search} onChange={setSearch} />}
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
            query={sound ? query : undefined}
            kinds={sound ? SOUND_KINDS : selectedLook && NEW_GAME_VISUAL_KINDS}
            audioLayout={sound || undefined}
            soundRatings={sound ? assets.soundRatings : assets.assetRatings}
            onSoundRate={(items, vote, note) => assets.rate(sound, items, vote, note)}
            soundReviewsLocked={assets.reviewsLocked}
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
