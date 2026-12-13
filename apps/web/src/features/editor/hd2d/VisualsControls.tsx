import { GlassSegmented, GlassSlider, GlassSwitch } from '../../../components/glass';
import { GlassDevControl, GlassDevControlGroup, GlassDevSwatches } from '../../../components/glass/GlassDevPanel';
import type { useHd2dDraft } from './useHd2dDraft';
import {
  changedVisuals,
  HD2D_PRESETS,
  hd2dPreset,
  PIXEL_FINISHES,
  pixelFinish,
  setGodRays,
  setHd2dPreset,
  setPixelFinish,
  setTint,
  TINTS,
} from './visuals-controls';

export function VisualsControls({
  lighting: { draft, kept, push, toggleClouds },
}: {
  lighting: NonNullable<ReturnType<typeof useHd2dDraft>>;
}) {
  const changed = changedVisuals(draft, kept);
  const intensity = draft.lighting.shafts?.intensity ?? 0;

  return (
    <>
      <GlassDevControlGroup label="Lighting" showChevron={false}>
        <GlassDevControl label="HD-2D" changed={changed.preset}>
          <GlassSegmented
            density="compact"
            label="HD-2D preset"
            options={HD2D_PRESETS}
            value={hd2dPreset(draft)}
            onValueChange={(value) => push(setHd2dPreset(draft, value))}
          />
        </GlassDevControl>
        <GlassDevControl label="God rays" changed={changed.rays}>
          <GlassSlider
            aria-label="God rays"
            min={0}
            max={1}
            step={0.01}
            value={intensity}
            changed={changed.rays}
            displayValue={String(Number(intensity.toFixed(2)))}
            onChange={(event) => push(setGodRays(draft, event.currentTarget.valueAsNumber))}
          />
        </GlassDevControl>
        <GlassDevControl label="Cloud shadows" changed={changed.clouds}>
          <GlassSwitch
            aria-label="Cloud shadows"
            checked={draft.lighting.clouds !== undefined}
            onCheckedChange={toggleClouds}
          />
        </GlassDevControl>
      </GlassDevControlGroup>
      <GlassDevControlGroup label="Finish" showChevron={false}>
        <GlassDevControl label="Pixel finish" changed={changed.pixel}>
          <GlassSegmented
            density="compact"
            label="Pixel finish"
            options={PIXEL_FINISHES}
            value={pixelFinish(draft)}
            onValueChange={(value) => push(setPixelFinish(draft, value))}
          />
        </GlassDevControl>
        <GlassDevControl label="Tint" changed={changed.tint}>
          <GlassDevSwatches
            label="Colour grade"
            options={TINTS}
            value={draft.lighting.ambient.color.toLowerCase()}
            onValueChange={(value) => push(setTint(draft, value))}
          />
        </GlassDevControl>
      </GlassDevControlGroup>
    </>
  );
}
