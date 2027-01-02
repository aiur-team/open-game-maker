import { beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { type ApiRole, byteRoutes, prodAllowsRoute } from '../src/app/roles.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { appRequests, type AppRequest } from './app-requests.js';
import { homeOnly, makersAreas, nobodyAnswers, unreadPaths } from './app-routes-list.js';
import { makeDeps } from './helpers.js';

// Production serves only a part of the API (#3723). This compares what the app's code asks for with what production
// answers, so a screen for players can't come to depend on the home server unnoticed.

type Route = { method: string; path: string };

/** The routes that a role really answers, each `:name` as `:`. */
async function served(role: ApiRole): Promise<Route[]> {
  const deps = makeDeps();
  const { mounted } = await scanRoutes(createApp(deps), { deps, role });
  const routes: Route[] = [];
  for (const { prefix, file } of mounted) {
    const module = (await import(new URL(`../src/${file}`, import.meta.url).href)) as { default: { routes: Route[] } };
    for (const { method, path: own } of module.default.routes) {
      const path = `${prefix}${own}`.replaceAll('//', '/').replace(/(?<=.)\/$/u, '');
      if (method === 'ALL' && !path.endsWith('/*')) continue;
      if (role === 'prod' && (!prodAllowsRoute(file.split('/')[0]!, method, own) || byteRoutes.includes(path)))
        continue;
      routes.push({ method, path: path.replaceAll(/:[^/]+/gu, ':') });
    }
  }
  return routes;
}

/** How loosely a request fits a route: 0 is exact, undefined not at all. `*` in a request is a part nobody knows. */
function looseness(request: string, route: string): number | undefined {
  const asked = request.split('/');
  let parts = route.split('/');
  let loose = 0;
  if (parts.at(-1) === '*' && asked.length >= parts.length) {
    parts = [...parts.slice(0, -1), ...asked.slice(parts.length - 1).map(() => ':')];
    loose = 1_000;
  }
  if (asked.length !== parts.length) return undefined;
  for (const [at, part] of parts.entries()) {
    if (part === asked[at]) continue;
    if (part === ':') loose += asked[at] === '*' ? 0 : 1;
    /* Only what comes last can be a word the code chooses, such as `stop`; before it stand names of things. */
    else if (asked[at] === '*' && at === parts.length - 1) loose += 100;
    else return undefined;
  }
  return loose;
}

/** The routes that answer a request: the closest ones, and every method when nobody knows it. */
function answers(routes: readonly Route[], { method, path }: AppRequest): string[] {
  const fits = routes
    .filter((route) => method === '*' || route.method === method || route.method === 'ALL')
    .map((route) => ({ name: `${route.method} ${route.path}`, loose: looseness(path, route.path) }))
    .filter((fit): fit is { name: string; loose: number } => fit.loose !== undefined);
  const closest = Math.min(...fits.map(({ loose }) => loose));
  return [...new Set(fits.filter(({ loose }) => loose === closest).map(({ name }) => name))];
}

const named = ({ file, method, path }: AppRequest) => `${file} ${method} ${path}`;
/** A file named in homeOnly serves players too, also inside an area of makers. */
const areaOf = (file: string) =>
  file in homeOnly ? undefined : Object.keys(makersAreas).find((area) => file.startsWith(area));

describe('what the app asks for', () => {
  let requests: AppRequest[];
  let unread: string[];
  let prod: Route[];
  let studio: Route[];
  beforeAll(async () => {
    ({ requests, unread } = appRequests());
    [prod, studio] = await Promise.all([served('prod'), served('studio')]);
  }, 180_000);

  const fromHome = () => {
    const known = [...studio, ...prod];
    return requests.filter((request) => {
      const here = new Set(answers(prod, request));
      return answers(known, request).some((route) => !here.has(route));
    });
  };

  it('reads the requests of the whole app', () => {
    expect(requests.length).toBeGreaterThan(250);
    expect(requests.map(named)).toEqual(
      expect.arrayContaining([
        'routes/game/recordPlay.ts POST /api/v1/games/*/play',
        'features/editor/save-api.ts PUT /api/v1/games/*/saves/*',
        'lib/api/devices.ts PATCH /api/v1/me/devices/*',
      ]),
    );
    expect(unread, 'paths this test cannot read: check them by hand, then list them in unreadPaths').toEqual(
      unreadPaths,
    );
  });

  it('is answered by production, unless only makers ask for it', () => {
    const asked = fromHome()
      .filter(({ file }) => !areaOf(file))
      .map(named)
      .sort();
    expect(
      asked,
      'production does not answer a new one of these (services/api/src/app/roles.ts). Serve it there, or make sure that ' +
        'the screens of players work without it, and add it to homeOnly',
    ).toEqual(
      Object.entries(homeOnly)
        .flatMap(([file, { asks }]) => asks.map((ask) => `${file} ${ask}`))
        .sort(),
    );
  });

  it('names no area of makers that stopped asking the home server', () => {
    const areas = new Set(fromHome().map(({ file }) => areaOf(file)));
    expect(Object.keys(makersAreas).filter((area) => !areas.has(area))).toEqual([]);
  });

  it('is answered by some server', () => {
    const lost = requests.filter((request) => answers([...studio, ...prod], request).length === 0).map(named);
    expect(lost.sort(), 'neither server has a route for these').toEqual(Object.keys(nobodyAnswers).sort());
  });
});
