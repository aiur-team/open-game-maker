import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { Hono } from 'hono';

import {
  type ApiRole,
  byteRoutes,
  bytesNotServedHere,
  contextRoles,
  identityFromProd,
  identityWriteRoutes,
  mountsIn,
  prodAllowsRoute,
} from './roles.js';
import { passToStudio, passUnknownBuild, passUnknownGame } from './studio-pass.js';
import type { ApiBindings, AppDeps } from './types.js';

type RoutesModule = {
  default?: unknown;
  prefix?: unknown;
  setup?: unknown;
};

const contextName = /^[a-z][a-z0-9-]*$/;
// tsx/vitest run src (routes.ts); production runs dist (routes.js).
const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';

function mountedRoutePath(prefix: string, routePath: string): string {
  const base = prefix === '/' ? '' : prefix.replace(/\/$/, '');
  const route = routePath === '/' ? '' : routePath.startsWith('/') ? routePath : `/${routePath}`;
  return `${base}${route}` || '/';
}

// Mounts every `<root>/<context>/routes.<ext>` in name order. Its default export is a Hono app,
// mounted at `export const prefix` or `/api/v1/<context>`; an optional `setup(deps, role)` runs first
// (resolver registration, event subscriptions). Nothing else under a context can mount.
// With a role, only the contexts roles.ts gives that role mount; prod also refuses byte routes and every route
// roles.ts does not allow it. Without one (tests on a temporary root), every context but the prod-only ones mounts.
export async function scanRoutes(
  app: Hono<ApiBindings>,
  opts: { deps: AppDeps; root?: URL; role?: ApiRole },
): Promise<{ mounted: { prefix: string; file: string }[] }> {
  const root = fileURLToPath(opts.root ?? new URL('../', import.meta.url));
  const mounted: { prefix: string; file: string }[] = [];
  const mountedRoutes = new Map<string, string>();
  opts.deps.config.production = opts.role === 'prod';
  // Hono answers with the first matching handler, so these registrations win over any context's route.
  if (opts.role === 'prod') {
    for (const path of byteRoutes) app.all(path, bytesNotServedHere);
    app.all('/api/v1/games/:gameId/*', passUnknownGame);
    app.post('/api/v1/games/:gameId/play-token', passUnknownBuild);
  } else if (opts.deps.config.identitySource === 'prod')
    for (const [method, path] of identityWriteRoutes) app.on(method, path, identityFromProd);

  const contexts = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'app' && contextName.test(entry.name))
    .map((entry) => entry.name)
    .sort();

  for (const context of contexts) {
    const file = `${root}/${context}/routes.${extension}`;
    if (!existsSync(file)) continue;
    if (opts.role === undefined ? contextRoles[context]?.includes('studio') === false : !mountsIn(context, opts.role)) {
      if (contextRoles[context] === undefined) opts.deps.log({ event: 'unroled_context', context });
      continue;
    }

    const module = (await import(pathToFileURL(file).href)) as RoutesModule;
    if (!(module.default instanceof Hono)) throw new Error(`${file}: default export must be a Hono app`);
    const prefix = module.prefix ?? `/api/v1/${context}`;
    if (typeof prefix !== 'string' || !prefix.startsWith('/')) throw new Error(`${file}: prefix must start with /`);
    if (module.setup !== undefined && typeof module.setup !== 'function') {
      throw new Error(`${file}: setup must be a function`);
    }

    const mountedFile = `${context}/routes.${extension}`;
    const routes = (module.default as Hono<ApiBindings>).routes.map(({ method, path: routePath }) => {
      const path = mountedRoutePath(prefix, routePath);
      return { key: `${method} ${path}`, method, path, routePath };
    });
    for (const route of routes) {
      const existingFile = mountedRoutes.get(route.key);
      if (existingFile !== undefined) {
        throw new Error(`${file}: route ${route.method} ${route.path} is already mounted by ${existingFile}`);
      }
    }

    if (opts.role === 'prod') {
      for (const { method, path, routePath } of routes) {
        if (prodAllowsRoute(context, method, routePath)) continue;
        if (path.startsWith('/api/')) app.on(method, path, passToStudio);
        app.on(method, path, (c) => c.notFound());
      }
    }
    (module.setup as ((deps: AppDeps, role?: ApiRole) => void) | undefined)?.(opts.deps, opts.role);
    app.route(prefix, module.default as Hono<ApiBindings>);
    for (const route of routes) mountedRoutes.set(route.key, mountedFile);
    mounted.push({ prefix, file: mountedFile });
  }

  // After every route of prod, so nothing that prod serves itself asks the studio.
  if (opts.role === 'prod') app.all('/api/*', passToStudio);

  return { mounted };
}
