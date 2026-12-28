import { useState, type ComponentProps } from 'react';

import type { AssetBrowserItem } from '../../components/glass';
import { isPool, startingClip, withPicks } from './asset-slots';
import { EditorAssetBrowser } from './EditorAssetBrowser';
import type { ControlContext } from './Inspector';
import { SlotClips, useClips } from './SlotClips';

/**
 * The asset browser at what the game approved for a slot. Its check puts the selected assets in the slot. An animation
 * slot plays one clip of one asset, which the creator can choose in the asset's review window.
 */
export function SlotBrowser({
  slot,
  onPick,
  ...sheet
}: Pick<ComponentProps<typeof EditorAssetBrowser>, 'gameId' | 'game' | 'opener' | 'onClose'> & {
  slot: ControlContext;
  onPick(items: readonly AssetBrowserItem[], value: NonNullable<ReturnType<typeof withPicks>>): void;
}) {
  const { control } = slot;
  const { assetKind, rigId, names } = control.widget as Extract<typeof control.widget, { kind: 'asset' }>;
  const animated = assetKind === 'animation';
  const pool = isPool(control);
  const label = `${pool ? 'Add to' : 'Use for'} ${control.label}`;

  const [selected, setSelected] = useState<string>();
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({});
  const clips = useClips(animated ? selected : undefined);
  const clip = selected && (chosen[selected] ?? (clips.data && startingClip(slot, clips.data)));

  function fill(items: readonly AssetBrowserItem[]) {
    if (animated && !clip) {
      void clips.refetch();
      return 'Could not load its clips. Try again.';
    }
    const value = withPicks(
      slot,
      items.map(({ id }) => (animated ? { id, clip } : { id })),
    );
    if (value === undefined) return `Already in ${control.label}`;
    onPick(items, value);
  }
  return (
    <EditorAssetBrowser
      {...sheet}
      label={label}
      initialPath={animated ? [] : ['audio', assetKind]}
      editorKind={assetKind}
      editorRig={rigId}
      names={names}
      onSelectionChange={(items) => setSelected(items[0]?.id)}
      preview={
        animated
          ? ({ id }, select) => (
              <SlotClips
                gameId={sheet.gameId}
                slot={slot}
                assetId={id}
                chosen={chosen[id]}
                onChoose={(name) => {
                  setChosen((before) => ({ ...before, [id]: name }));
                  select();
                }}
              />
            )
          : undefined
      }
      pick={{ label, single: animated || !pool, onPick: animated && clips.isLoading ? undefined : fill }}
    />
  );
}
