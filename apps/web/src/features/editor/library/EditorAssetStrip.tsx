import { useMemo } from 'react';
import type { EditorLibraryItem, GameManifest } from '@ogm/contracts/browser';
import { Icon } from '../../../components/Icon';
import { GlassDialog, GlassEditorStrip, GlassOrb, type GlassEditorStripItem } from '../../../components/glass';
import { CatalogueIcon } from '../../../components/glass/CatalogueIcon';
import { useEditorSceneStripItems } from '../scenes/useEditorSceneStripItems';
import { AssetLibrary } from './AssetLibrary';
import { libraryThumbUrl, useEditorLibrary } from './use-editor-library';

const QUICK_ASSETS = 12;
const EMPTY_CARDS: readonly EditorLibraryItem[] = [];

export function EditorAssetStrip({
  gameId,
  visible = true,
  build,
  scenarios,
  scenesVisible,
  sceneRevision,
  preserveRun,
  beforeOpenScene,
  onOpenScene,
  assetsReady,
  palette,
  selectedPrefab,
  onPickPrefab,
  picksQuery,
  onOpenPicks,
  onClosePicks,
}: {
  gameId: string;
  visible?: boolean;
  build?: string;
  scenarios?: readonly string[];
  scenesVisible: boolean;
  sceneRevision?: number;
  preserveRun?: boolean;
  beforeOpenScene?(): Promise<boolean>;
  onOpenScene?(): void;
  assetsReady: boolean;
  palette?: GameManifest['palette'];
  selectedPrefab?: string;
  onPickPrefab?(prefab: string): boolean | void;
  picksQuery: string | null;
  onOpenPicks(query: string): void;
  onClosePicks(): void;
}) {
  const scenes = useEditorSceneStripItems(gameId, build, scenarios, scenesVisible, {
    revision: sceneRevision,
    preserveRun,
    beforeOpen: beforeOpenScene,
    onOpen: onOpenScene,
  });
  // Backdrop entries apply scene settings from the Backdrops palette.
  const placeablePalette = useMemo(
    () =>
      palette && { ...palette, items: palette.items.filter((item) => !item.prefab.startsWith('scenery-backdrop:')) },
    [palette],
  );
  const placeable = placeablePalette?.items ?? [];
  // A game with four pictured palette items already fills the visible strip.
  const useLibrary = !onPickPrefab || placeable.filter((item) => item.thumbnail).length < 4;
  const library = useEditorLibrary(gameId, assetsReady && useLibrary);
  const cards = library.data?.items ?? EMPTY_CARDS;
  const byId = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards]);
  const shownCards = new Set<string>();
  const assets: GlassEditorStripItem[] = [];
  for (const item of placeable) {
    const card = typeof item.assetId === 'string' ? byId.get(item.assetId) : undefined;
    const thumbnail = item.thumbnail ?? (card && libraryThumbUrl(gameId, card.id));
    if (!thumbnail || !onPickPrefab) continue;
    if (card) shownCards.add(card.id);
    assets.push({
      id: `prefab:${item.prefab}`,
      label: item.label,
      thumbnail,
      fallback: <Icon name="chest" />,
      pressed: item.prefab === selectedPrefab,
      onSelect: () => onPickPrefab(item.prefab),
    });
    if (assets.length === QUICK_ASSETS) break;
  }
  for (const card of cards) {
    if (assets.length === QUICK_ASSETS) break;
    if (shownCards.has(card.id)) continue;
    assets.push({
      id: `asset:${card.id}`,
      label: card.label,
      thumbnail: libraryThumbUrl(gameId, card.id),
      fallback: <Icon name="chest" />,
      onSelect: () => onOpenPicks(card.label),
    });
  }

  return (
    <>
      {visible && (
        <GlassEditorStrip
          items={[...scenes, ...assets]}
          revealItemId={scenes.find(({ pressed }) => pressed)?.id}
          onSearch={() => onOpenPicks('')}
          searchExpanded={picksQuery !== null}
        />
      )}
      {picksQuery !== null && (
        <GlassDialog title="Map" className="ogm-bottom editor-picks-dialog" onClose={onClosePicks}>
          <div
            style={{ display: 'contents' }}
            onKeyDown={(event) => {
              // The dialog uses native focus. Let its controls handle Enter before spatial navigation does.
              if (event.key === 'Enter') event.stopPropagation();
              if (!event.key.startsWith('Arrow')) return;
              event.stopPropagation();
              // Real keys retain their native behavior, including caret movement in Search.
              if (event.isTrusted) return;
              const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('input:enabled, button:enabled')];
              const index = controls.findIndex((control) => control === event.target);
              if (index < 0) return;
              const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
              controls[(index + step + controls.length) % controls.length]?.focus();
            }}
          >
            <AssetLibrary
              key={picksQuery}
              gameId={gameId}
              picks={{
                query: picksQuery,
                palette: placeablePalette,
                onPickPrefab: onPickPrefab
                  ? (prefab) => {
                      if (onPickPrefab(prefab) !== false) onClosePicks();
                    }
                  : undefined,
              }}
            />
            <GlassOrb size="sm" aria-label="Collapse panel" className="editor-picks-close" onClick={onClosePicks}>
              <CatalogueIcon name="chevronDown" />
            </GlassOrb>
          </div>
        </GlassDialog>
      )}
    </>
  );
}
