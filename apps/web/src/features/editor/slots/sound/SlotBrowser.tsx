import type { ComponentProps } from 'react';

import type { AssetBrowserItem } from '../../../../components/glass';
import { isPool, soundKind, withPicks } from '../../asset-slots';
import { EditorAssetBrowser } from '../../EditorAssetBrowser';
import type { ControlContext } from '../../Inspector';

type Sheet = Pick<ComponentProps<typeof EditorAssetBrowser>, 'gameId' | 'game' | 'opener' | 'onClose'>;

/** The asset browser at the tracks the game approved for a slot. Its check puts the selected ones in the slot. */
export function SlotBrowser({
  slot,
  onPick,
  ...sheet
}: Sheet & {
  slot: ControlContext;
  onPick(items: readonly AssetBrowserItem[], value: NonNullable<ReturnType<typeof withPicks>>): void;
}) {
  const { control } = slot;
  const kind = soundKind(control);
  const pool = isPool(control);
  const label = `${pool ? 'Add to' : 'Use for'} ${control.label}`;
  return (
    <EditorAssetBrowser
      {...sheet}
      label={label}
      initialPath={kind ? ['audio', kind] : ['audio']}
      editorKind={kind}
      pick={{
        label,
        single: !pool,
        onPick(items) {
          const ids = items.map(({ id }) => id);
          const value = withPicks(slot, ids);
          if (value === undefined) return `Already in ${control.label}`;
          onPick(items, value);
        },
      }}
    />
  );
}
