import { GlassDevControl, GlassInput, GlassSwitch } from '../../../components/glass';
import { useEditorShell } from './context';

/**
 * Snap and Grid, for whatever is placed or moved. The boards draw neither, so they end the gear's list in a category with
 * a canvas. They are this device's own, so the buttons above them never save or revert them.
 */
export function GridSettings() {
  const { snap, setSnap } = useEditorShell();
  return (
    <div className="set grid-settings" role="group" aria-label="Grid">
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
          value={snap.grid}
          onChange={({ currentTarget }) => {
            if (currentTarget.valueAsNumber > 0) setSnap({ ...snap, grid: currentTarget.valueAsNumber });
          }}
        />
      </GlassDevControl>
    </div>
  );
}
