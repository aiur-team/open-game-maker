import { GlassDevControl, GlassSegmented } from '../../../components/glass';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { keepInputKeys } from '../settings/keys';
import { useEditorShell } from '../shell';
import type { ScenePieces } from '../tools/scene-things';

/** A piece of the open map scene: V2PlaceEdit's Facing, where it has more than one. */
export function PieceProperties({ pieces, unit }: { pieces: ScenePieces; unit: string }) {
  const { openProperties, size } = useEditorShell();
  const { ways, now = '' } = pieces.facing(unit);
  const options = [...ways].sort((one, other) => 'NESW'.indexOf(one) - 'NESW'.indexOf(other));
  return (
    <div className="set" onKeyDown={keepInputKeys}>
      {options.length > 1 ? (
        <div className="host">
          <GlassDevControl label="Facing">
            <GlassSegmented
              label="Facing"
              value={now}
              options={options.map((way) => ({ value: way, label: way }))}
              onValueChange={(way) => pieces.face(unit, way)}
            />
          </GlassDevControl>
        </div>
      ) : null}
      <ButtonRow>
        <PanelButton tone="ghost" onClick={() => pieces.copy(unit)}>
          Copy
        </PanelButton>
        <PanelButton tone="ghost" onClick={() => pieces.remove([unit])}>
          Delete
        </PanelButton>
      </ButtonRow>
      {size === 'desktop' ? null : (
        <ButtonRow>
          <PanelButton tone="go" onClick={() => openProperties(undefined)}>
            Done
          </PanelButton>
        </ButtonRow>
      )}
    </div>
  );
}
