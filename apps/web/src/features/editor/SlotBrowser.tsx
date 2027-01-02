import { useState, type ComponentProps } from 'react';

import { browserAllowed, isAllowed } from '../../components/asset-browser/data';
import { useAllowlist } from '../../components/asset-browser/use-allowlist';
import type { AssetBrowserItem } from '../../components/glass';
import { isPool, slotPicks, startingClip, withPicks } from './asset-slots';
import { EditorAssetBrowser } from './EditorAssetBrowser';
import type { ControlContext } from './control-context';
import { SlotClips, useClips } from './SlotClips';
import { useTracks } from './slots/sound/tracks';

/**
 * The asset browser at what the game approved for a slot. Its check puts the selected assets in the slot. An animation
 * slot plays one clip of one asset, which the creator can choose in the asset's review window. A sound slot opens with
 * the approved tracks it plays selected, at their artist when they share one, so unticking one takes it out.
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

  const ids = animated ? [] : slotPicks(slot).map(({ id }) => id);
  const tracks = useTracks(ids);
  const allowlist = useAllowlist(sheet.gameId, ids.length > 0);
  const approved = allowlist.data && browserAllowed(allowlist.data);
  // A track the catalogue no longer has, or the game did not approve, is not offered, so it stays in the slot.
  const current = ids.flatMap((id) => tracks.found?.find((item) => item.id === id && isAllowed(approved, item)) ?? []);
  // What the browser started with: it keeps its own selection from then on.
  const [start, setStart] = useState<readonly AssetBrowserItem[]>();
  if (!start && !tracks.loading && !(ids.length > 0 && allowlist.isLoading)) setStart(current);
  const offered = start?.map(({ id }) => id) ?? [];
  const packs = [...new Set(start?.map(({ packId }) => packId))];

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
      // A track taken out on its card while the browser was open does not come back.
      items
        .filter(({ id }) => !offered.includes(id) || ids.includes(id))
        .map(({ id }) => (animated ? { id, clip } : { id })),
      offered,
    );
    if (value === undefined) return `Already in ${control.label}`;
    onPick(items, value);
  }
  return (
    <EditorAssetBrowser
      {...sheet}
      label={label}
      loading={!start}
      initialPath={animated ? [] : ['audio', assetKind]}
      initialSelection={start}
      initialPacks={packs.length === 1 && packs[0] ? [packs[0]] : undefined}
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
