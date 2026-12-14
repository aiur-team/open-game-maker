import type React from 'react';
import { matchPath } from 'react-router';

export type ScreenRoute = {
  path: string;
  element: React.ReactNode;
  chrome: 'bare' | 'app';
  auth: 'none' | 'required';
  children?: { path: string; element: React.ReactNode }[];
};

export function gameRootMode(pathname: string, search: string): 'edit' | 'play' | undefined {
  if (!matchPath('/g/:gameId', pathname)) return undefined;
  return new URLSearchParams(search).get('mode') === 'edit' ? 'edit' : 'play';
}
