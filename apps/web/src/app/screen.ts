import type React from 'react';
import { matchPath } from 'react-router';

export type ScreenRoute = {
  path: string;
  element: React.ReactNode;
  chrome: 'bare' | 'app';
  auth: 'none' | 'required';
  /** Shown while the app finds out who is signed in; on the title, also while an optional session is read. */
  loading?: React.ReactNode;
  children?: { path: string; element: React.ReactNode }[];
};

/** The chat bar stays off live play, settings and the New Game Logo step (a form with its own field). */
export function hidesChatBar(pathname: string, search: string): boolean {
  if (gameRootMode(pathname, search) === 'play' || /^\/settings(\/|$)/.test(pathname)) return true;
  return matchPath('/new', pathname) !== null && new URLSearchParams(search).get('step') === 'logo';
}

export function gameRootMode(pathname: string, search: string): 'edit' | 'play' | undefined {
  if (!matchPath('/g/:gameId', pathname)) return undefined;
  return new URLSearchParams(search).get('mode') === 'edit' ? 'edit' : 'play';
}
