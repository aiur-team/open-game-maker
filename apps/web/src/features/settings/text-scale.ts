import { loadSettings } from '../editor/hud/settings';

/** Apply the player's text size to the app's own screens, and keep it applied as it changes. */
export function installTextScale(): void {
  const apply = () => document.documentElement.style.setProperty('--ogm-text-scale', String(loadSettings().textScale));
  apply();
  window.addEventListener('ogm:player-settings', apply);
  window.addEventListener('storage', apply);
}
