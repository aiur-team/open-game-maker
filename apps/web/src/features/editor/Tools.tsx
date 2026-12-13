import type { GameManifest } from '@ogm/contracts/browser';

import { GlassButton, GlassCheckbox, GlassInput } from '../../components/glass';

import type { SnapPrefs } from './SnapPrefs';

type ToolsProps = {
  tools: GameManifest['tools'];
  active: string;
  snap: SnapPrefs;
  canRedo: boolean;
  onTool(tool: string): void;
  onSnap(prefs: SnapPrefs): void;
  onRedo(): void;
};

export function Tools({ tools, active, snap, canRedo, onTool, onSnap, onRedo }: ToolsProps) {
  return (
    <div className="editor-tools" aria-label="Additional tools">
      {tools.map((tool) => (
        <GlassButton size="sm" key={tool} pressed={tool === active} onClick={() => onTool(tool)}>
          {tool}
        </GlassButton>
      ))}
      <GlassButton size="sm" disabled={!canRedo} onClick={onRedo}>
        Redo
      </GlassButton>
      <GlassCheckbox
        className="snap-toggle"
        label="Snap"
        checked={snap.enabled}
        onChange={(event) => onSnap({ ...snap, enabled: event.currentTarget.checked })}
      />
      <label className="grid-size">
        Grid
        <GlassInput
          type="number"
          min="0.125"
          max="1024"
          step="0.125"
          value={snap.grid}
          onChange={(event) => {
            if (event.currentTarget.valueAsNumber > 0) onSnap({ ...snap, grid: event.currentTarget.valueAsNumber });
          }}
        />
      </label>
    </div>
  );
}
