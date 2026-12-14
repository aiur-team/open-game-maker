import { useEffect, useState } from 'react';

export type LightTheme = 'light' | 'prism';
export type Theme = 'dark' | LightTheme;

const STORAGE_KEY = 'ogm.theme';
const LIGHT_THEME_KEY = 'ogm.lightTheme';
const EVENT = 'ogm:theme';

export function isLightTheme(value: unknown): value is LightTheme {
  return value === 'light' || value === 'prism';
}

export function loadTheme(storage?: Storage): Theme {
  try {
    const saved = (storage ?? localStorage).getItem(STORAGE_KEY);
    return isLightTheme(saved) ? saved : 'dark';
  } catch {
    return 'dark';
  }
}

function applyTheme(theme: Theme): void {
  document.documentElement.dataset.ogmTheme = theme;
}

function currentTheme(): Theme {
  const current = document.documentElement.dataset.ogmTheme;
  return current === 'dark' || isLightTheme(current) ? current : loadTheme();
}

let unsavedPalette: LightTheme | undefined;

export function preferredLightTheme(): LightTheme {
  if (unsavedPalette) return unsavedPalette;
  try {
    return localStorage.getItem(LIGHT_THEME_KEY) === 'prism' ? 'prism' : 'light';
  } catch {
    return 'light';
  }
}

export function saveTheme(theme: Theme, storage?: Storage): void {
  try {
    const device = storage ?? localStorage;
    device.setItem(STORAGE_KEY, theme);
    if (isLightTheme(theme)) {
      device.setItem(LIGHT_THEME_KEY, theme);
      unsavedPalette = undefined;
    }
  } catch {
    // Device storage is optional; the theme still applies for this visit.
    if (isLightTheme(theme)) unsavedPalette = theme;
  }
  applyTheme(theme);
  window.dispatchEvent(new CustomEvent<Theme>(EVENT, { detail: theme }));
}

/** Apply the saved theme before the first render, and follow changes made in other tabs. */
export function installTheme(): void {
  applyTheme(loadTheme());
  window.addEventListener('storage', (event) => {
    if (event.key === LIGHT_THEME_KEY || event.key === null) unsavedPalette = undefined;
    if (event.key === STORAGE_KEY || event.key === null) applyTheme(loadTheme());
  });
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(currentTheme);
  useEffect(() => {
    const sync = (event: Event) => {
      if (event instanceof StorageEvent && event.key !== STORAGE_KEY && event.key !== null) return;
      setTheme(
        event instanceof CustomEvent && (event.detail === 'dark' || isLightTheme(event.detail))
          ? event.detail
          : loadTheme(),
      );
    };
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    setTheme(currentTheme());
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return [theme, saveTheme];
}
