import { GlassSegmented, GlassSwitch } from '../../components/glass';
import { isLightTheme, preferredLightTheme, saveTheme, type LightTheme, type Theme } from './theme';

const PALETTES = [
  { value: 'light', label: 'Sunrise' },
  { value: 'prism', label: 'Prism' },
];

export function ThemeSwitch({ theme }: { theme: Theme }) {
  return (
    <GlassSwitch
      aria-label="Light mode"
      material="canvas"
      checked={isLightTheme(theme)}
      onCheckedChange={(enabled) => saveTheme(enabled ? preferredLightTheme() : 'dark')}
    />
  );
}

export function LightThemePicker({ theme }: { theme: LightTheme }) {
  return (
    <GlassSegmented
      label="Light palette"
      value={theme}
      options={PALETTES}
      onValueChange={(value) => {
        if (isLightTheme(value)) saveTheme(value);
      }}
    />
  );
}
