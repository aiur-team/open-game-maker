import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { matchRoutes, type RouteObject } from 'react-router';
import { expect, it } from 'vitest';

import { screenRouteObjects } from './router';

type Inventory = {
  screens: Record<string, { source: string; route: string; known?: string[] }>;
  /** Addresses with a board that is not compared yet: the boards' names. */
  waiting: Record<string, string[]>;
  /** Addresses nobody drew a board for, and why. */
  none: Record<string, string>;
};

const root = resolve(process.cwd(), '../..');
const { screens, waiting, none } = JSON.parse(
  readFileSync(resolve(root, 'apps/web/design-parity/screens.json'), 'utf8'),
) as Inventory;

const joined = (parts: (string | undefined)[]) => parts.filter(Boolean).join('/');
const addresses = (routes: RouteObject[]): string[] =>
  routes.flatMap(({ path, children }) =>
    children ? [...new Set([path!, ...addresses(children).map((child) => joined([path, child]))])] : [path!],
  );
const tied = Object.values(screens).map(({ route }) =>
  joined(matchRoutes(screenRouteObjects, route.split('?')[0]!)!.map((match) => match.route.path)),
);

it('lists every address of the app: tied to its design, waiting to be tied, or without one', () => {
  const listed = [...tied, ...Object.keys(waiting), ...Object.keys(none)];
  const all = addresses(screenRouteObjects);
  expect(all.length).toBeGreaterThan(40);
  expect(all.filter((path) => !listed.includes(path))).toEqual([]);
  expect(listed.filter((path) => !all.includes(path))).toEqual([]);
  expect(Object.keys(none).filter((path) => path in waiting || tied.includes(path))).toEqual([]);
});

it('names only boards that are in the repository', () => {
  const board = (name: string) => resolve(root, `docs/design/ux-canvas/project/${name}.dc.html`);
  expect(
    Object.values(waiting)
      .flat()
      .filter((name) => !existsSync(board(name))),
  ).toEqual([]);
});

it('keeps a picture of the board, the app and the difference for every size that differs on main', () => {
  const missing = Object.entries(screens).flatMap(([screen, { known = [] }]) =>
    [...new Set(known.map((part) => part.split(' ')[0]))]
      .map((size) => `apps/web/design-parity/known/${screen}-${size}.webp`)
      .filter((path) => !existsSync(resolve(root, path))),
  );
  expect(missing).toEqual([]);
});
