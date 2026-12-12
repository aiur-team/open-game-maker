import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType, type Location } from 'react-router';

export const SETTINGS_RESOURCES_PATH = '/settings/energy';
export const GAMES_RESOURCES_PATH = `${SETTINGS_RESOURCES_PATH}?from=games`;
export const EDITOR_RESOURCES_SEGMENT = 'resources';
export const EDITOR_RESOURCES_MATCH = `/g/:gameId/${EDITOR_RESOURCES_SEGMENT}`;

export function editorResourcesLocation(gameId: string, search: string) {
  const editor = `/g/${encodeURIComponent(gameId)}`;
  const params = new URLSearchParams(search);
  params.set('mode', 'edit');
  return { page: `${editor}/${EDITOR_RESOURCES_SEGMENT}?${params}`, back: `${editor}?${params}` };
}

type ResourcesFocus = 'menu' | 'editor-chip' | 'editor-orb';

export function resourcesOrigin({ pathname, search, hash, key }: Location, focus?: ResourcesFocus) {
  return { resourcesFrom: `${pathname}${search}${hash}`, resourcesFocus: focus ? { key, target: focus } : undefined };
}

export function useResourcesReturnFocus(restore: (target: ResourcesFocus) => void) {
  const location = useLocation();
  const action = useNavigationType();
  const previous = useRef(location);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = location;
    if (action !== 'POP' || from.key === location.key) return;
    const state = from.state as ReturnType<typeof resourcesOrigin> | null;
    if (state?.resourcesFocus?.key === location.key) restore(state.resourcesFocus.target);
  }, [action, location, restore]);
}

export function resourcesBack(state: unknown, fallback: string, openerScope?: RegExp): string | -1 {
  const from = (state as ReturnType<typeof resourcesOrigin> | null)?.resourcesFrom;
  if (typeof from !== 'string') return fallback;
  const pathname = (value: string) => value.split(/[?#]/u, 1)[0]?.replace(/\/+$/u, '');
  const opener = pathname(from) ?? '';
  if (openerScope ? !openerScope.test(opener) : opener !== pathname(fallback)) return fallback;
  // In-app links push Resources above the opener. Forward navigation retains the same opener.
  return -1;
}
