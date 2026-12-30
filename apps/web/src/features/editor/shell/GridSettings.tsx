import { useState } from 'react';

import { GlassDevControl, GlassInput, GlassSwitch } from '../../../components/glass';
import { listKeys } from '../settings/keys';
import type { SnapPrefs } from '../SnapPrefs';

/**
 * Snap and Grid, for whatever is placed or moved. The boards draw neither, so they end the gear's list in a category with
 * a canvas, and the game's settings in the v1 editor. They are this device's own, so the buttons above them never save or
 * revert them.
 */
export function GridSettings({ snap, setSnap }: { snap: SnapPrefs; setSnap(snap: SnapPrefs): void }) {
  /* What is being typed: "0" on the way to "0.5" is no grid yet. */
  const [typed, setTyped] = useState<string>();
  return (
    <div className="set grid-settings" role="group" aria-label="Grid" onKeyDown={listKeys}>
      <GlassDevControl label="Snap">
        <GlassSwitch
          aria-label="Snap"
          checked={snap.enabled}
          onCheckedChange={(enabled) => setSnap({ ...snap, enabled })}
        />
      </GlassDevControl>
      <GlassDevControl label="Grid">
        <GlassInput
          type="number"
          aria-label="Grid size"
          min="0.125"
          max="1024"
          step="0.125"
          value={typed ?? snap.grid}
          onChange={({ currentTarget }) => {
            setTyped(currentTarget.value);
            const grid = currentTarget.valueAsNumber;
            if (grid >= 0.125 && grid <= 1024) setSnap({ ...snap, grid });
          }}
          onBlur={() => setTyped(undefined)}
        />
      </GlassDevControl>
    </div>
  );
}
