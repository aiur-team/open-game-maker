import type React from 'react';
import { matchPath } from 'react-router';

type ScreenChild = { path: string; element: React.ReactNode; children?: ScreenChild[] };

export type ScreenRoute = {
  path: string;
  element: React.ReactNode;
  chrome: 'bare' | 'app';
  auth: 'none' | 'required';
  /** Shown while the app finds out who is signed in; on the title, also while an optional session is read. */
  loading?: React.ReactNode;
  /** Fetches the screen's script while a visit that opens here still asks who is signed in. */
  load?: () => Promise<void>;
  children?: ScreenChild[];
};

/** The chat bar stays off a game, playing or in its editor, the settings tabs, and the New Game steps Logo and Talk it through. */
export function hidesChatBar(pathname: string, search: string): boolean {
  if (gameRootMode(pathname, search) || /^\/settings(?!\/tools\/)(\/|$)/.test(pathname)) return true;
  const step = new URLSearchParams(search).get('step');
  return matchPath('/new', pathname) !== null && (step === 'logo' || step === 'talk');
}

export function gameRootMode(pathname: string, search: string): 'edit' | 'play' | undefined {
  if (!matchPath('/g/:gameId', pathname)) return undefined;
  return new URLSearchParams(search).get('mode') === 'edit' ? 'edit' : 'play';
}
