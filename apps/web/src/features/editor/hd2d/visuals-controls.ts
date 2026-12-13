import { color, component } from '../../../../../../docs/design/ogm-glass/tokens.json';
import { NEW_SHAFTS, sameDoc, type Hd2dDoc } from './controls';

export const HD2D_PRESETS = [
  { value: 'off', label: 'Off', intensity: 1 },
  { value: 'dusk', label: 'Dusk', intensity: 0.34 },
  { value: 'noon', label: 'Noon', intensity: 0.85 },
] as const;

export const PIXEL_FINISHES = [
  { value: 'off', label: 'Off' },
  { value: 'soft', label: 'Soft' },
  { value: 'crisp', label: 'Crisp' },
] as const;

export const TINTS = [
  // Neutral game lighting is white; the ungraded swatch is the canvas ink colour.
  { value: component.white, label: 'None', color: 'var(--ogm-ink-ink)' },
  { value: color['editor-tint'].warm.$value, label: 'Warm', color: 'var(--ogm-editor-tint-warm)' },
  { value: color['editor-tint'].cool.$value, label: 'Cool', color: 'var(--ogm-editor-tint-cool)' },
  { value: color['editor-tint'].night.$value, label: 'Night', color: 'var(--ogm-editor-tint-night)' },
] as const;

export function hd2dPreset(doc: Hd2dDoc) {
  if (doc.focus.mode === 'off') return 'off';
  return (
    HD2D_PRESETS.find(({ value, intensity }) => value !== 'off' && doc.lighting.ambient.intensity === intensity)
      ?.value ?? ''
  );
}

/** Presets change the ambient level and focus while keeping the separately tuned rays, clouds and tint. */
export function setHd2dPreset(doc: Hd2dDoc, value: string): Hd2dDoc {
  const preset = HD2D_PRESETS.find((item) => item.value === value);
  if (!preset) return doc;
  return {
    ...doc,
    lighting: { ...doc.lighting, ambient: { ...doc.lighting.ambient, intensity: preset.intensity } },
    focus: {
      ...doc.focus,
      mode: value === 'off' ? 'off' : doc.focus.mode === 'off' ? 'depthBands' : doc.focus.mode,
    },
  };
}

export function setGodRays(doc: Hd2dDoc, intensity: number): Hd2dDoc {
  if (!doc.lighting.shafts && intensity === 0) return doc;
  return {
    ...doc,
    lighting: { ...doc.lighting, shafts: { ...(doc.lighting.shafts ?? NEW_SHAFTS), intensity } },
  };
}

export function pixelFinish(doc: Hd2dDoc) {
  const pixelArt = doc.atmosphere.pixelArt;
  return pixelArt === undefined ? 'off' : pixelArt.sharp ? 'crisp' : 'soft';
}

export function setPixelFinish(doc: Hd2dDoc, value: string): Hd2dDoc {
  const atmosphere = { ...doc.atmosphere };
  if (value === 'off') delete atmosphere.pixelArt;
  else atmosphere.pixelArt = { filter: 'nearest', sharp: value === 'crisp' };
  return { ...doc, atmosphere };
}

export function setTint(doc: Hd2dDoc, color: string): Hd2dDoc {
  return { ...doc, lighting: { ...doc.lighting, ambient: { ...doc.lighting.ambient, color } } };
}

export function changedVisuals(draft: Hd2dDoc, saved: Hd2dDoc) {
  return {
    preset: !sameDoc(draft.focus, saved.focus) || draft.lighting.ambient.intensity !== saved.lighting.ambient.intensity,
    rays: !sameDoc(draft.lighting.shafts, saved.lighting.shafts),
    clouds: !sameDoc(draft.lighting.clouds, saved.lighting.clouds),
    pixel: pixelFinish(draft) !== pixelFinish(saved),
    tint: draft.lighting.ambient.color.toLowerCase() !== saved.lighting.ambient.color.toLowerCase(),
  };
}
