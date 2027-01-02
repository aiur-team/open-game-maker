import type { Context } from 'hono';

import type { ApiBindings } from './types.js';

// Studio is the NUC: agents, builds, previews and every draft. Prod (Railway) serves only players (#3310).
export const API_ROLES = ['studio', 'prod'] as const;
export type ApiRole = (typeof API_ROLES)[number];

const studio: readonly ApiRole[] = ['studio'];
const both: readonly ApiRole[] = ['studio', 'prod'];
const prod: readonly ApiRole[] = ['prod'];

// Every route context under src/ and the roles that mount it. scanRoutes never mounts a context missing here (a stale
// dist directory, say); test/api-roles.test.ts fails CI when a context in src/ has no entry.
export const contextRoles: Readonly<Record<string, readonly ApiRole[]>> = {
  accounts: both,
  achievements: both,
  admin: both,
  'agent-work': studio,
  // Studio only: prod mounts nothing that an agent could sign in with, so it knows no agent.
  agents: studio,
  analytics: both,
  artifacts: studio,
  'asset-allowlist': studio,
  'asset-originals': studio,
  'asset-scope': studio,
  'asset-updates': studio,
  auth: both,
  'blob-proxy': studio,
  blobs: studio,
  branches: studio,
  budget: studio,
  'build-activity': studio,
  'build-chat': studio,
  'build-files': studio,
  'build-order': studio,
  builds: studio,
  'card-reviews': studio,
  catalog: studio,
  commands: studio,
  'commit-boundary': studio,
  costs: studio,
  'creator-analytics': both,
  'creator-promotions': studio,
  credits: both,
  design: studio,
  'design-decisions': studio,
  'design-reset': studio,
  devices: both,
  'editor-library': studio,
  'editor-saved': studio,
  energy: studio,
  'executor-replies': studio,
  'executor-thread': studio,
  'external-games': studio,
  'fork-terms': studio,
  forks: studio,
  'game-access': both,
  'game-controls': both,
  'game-conversation': studio,
  'game-creation': studio,
  'game-drafts': studio,
  'game-source': studio,
  gameplay: studio,
  games: both,
  github: studio,
  health: both,
  'identity-sync': both,
  'input-checks': studio,
  internal: studio,
  invites: both,
  'job-commands': studio,
  jobs: studio,
  'link-preview': both,
  // Studio only: an agent signs in there.
  mcp: studio,
  narration: studio,
  'new-game': studio,
  'new-game-logos': studio,
  notify: both,
  operator: studio,
  'play-tokens': both,
  previews: studio,
  'promotion-releases': studio,
  promotions: both,
  // The studio's design routes answer the same address, from the build folders.
  'published-design': prod,
  // Players see the published copies of a game without the studio's `forks` (#5279).
  'published-forks': prod,
  // Moments of the live version, kept and opened on prod at the studio's addresses (#3738).
  'published-moments': prod,
  // The scenes that came with a version, at the addresses of the studio's `scenes` (#3681).
  'published-scenes': prod,
  qa: studio,
  releases: both,
  reports: both,
  'review-rounds': studio,
  reviews: studio,
  rooms: both,
  saves: both,
  scenery: studio,
  scenes: studio,
  'short-codes': both,
  snapshots: studio,
  'supported-games': studio,
  tasks: studio,
  telemetry: both,
  'ticket-workflow': studio,
  'unfinished-new-game': studio,
  uploads: studio,
  users: both,
  voice: studio,
  'web-shell': studio,
  'worker-progress': studio,
};

// Contexts prod mounts read-only: their GET and HEAD routes plus these player writes (`METHOD /path` in the context).
export const prodReadOnly: Readonly<Record<string, readonly string[]>> = {
  games: ['POST /games/:id/play'],
  'identity-sync': ['POST /intake/taken', 'POST /notices'],
  releases: [],
};

// Contexts of which prod serves only these routes; the rest of them answers 404 there (#3723). Prod owns the allow list,
// invitations and early access (identityWriteRoutes). Reports are read, triaged and repaired in the studio.
export const prodOnlyRoutes: Readonly<Record<string, readonly string[]>> = {
  admin: [
    'GET /invites',
    'DELETE /invites/:id',
    'GET /games/:id/early-access',
    'POST /games/:id/early-access',
    'PUT /games/:id/early-access/:userId',
    'DELETE /games/:id/early-access/:userId',
  ],
  // What players' apps send; prod keeps it for the studio, which alone reads it (#3738).
  analytics: ['POST /events'],
  'creator-analytics': ['POST /games/:gameId/play-events'],
  reports: ['POST /', 'POST /:id/bundle'],
  telemetry: ['POST /client-events'],
  users: ['GET /', 'POST /', 'PATCH /:email', 'DELETE /:email', 'POST /:email/invite'],
};

export function mountsIn(context: string, role: ApiRole): boolean {
  return contextRoles[context]?.includes(role) === true;
}

export function prodAllowsRoute(context: string, method: string, path: string): boolean {
  const route = `${method} ${path}`;
  const only = prodOnlyRoutes[context];
  if (only) return only.includes(route);
  const writes = prodReadOnly[context];
  return writes === undefined || ['ALL', 'GET', 'HEAD'].includes(method) || writes.includes(route);
}

// Routes that answer with asset bytes. Prod never serves bytes: the CDN does (#3307).
export const byteRoutes: readonly string[] = [
  '/api/v1/artifacts/bytes/*',
  '/api/v1/artifacts/preview-bytes/*',
  '/api/v1/artifacts/live-bytes/*',
  '/api/v1/artifacts/media/*',
  '/api/v1/build-files/:gameId/:buildId/:file',
  '/blobs/*',
  '/api/v1/blobs/*',
  '/api/v1/games/:id/card-image/:token',
  '/api/v1/games/:id/new-game-logo/:file',
  '/api/v1/link-preview/image/:token',
];

export const bytesNotServedHere = (c: Context<ApiBindings>) => c.json({ error: 'bytes_not_served_here' }, 404);

// With OGM_STUDIO_API_URL set, prod passes every API route that it doesn't serve itself, by the tables above, on to the
// studio for makers and administrators (#4734), except what starts with one of these:
export const neverPassedOn: readonly string[] = [
  // Services sign in here with secrets of their own.
  '/api/v1/internal/',
  '/api/v1/reports/triage/',
  // An agent signs in on the studio and gets a session there (#4691).
  '/api/v1/agents/',
  '/api/v1/me/agents',
  '/api/v1/mcp',
  // Bytes, and passes to them that hold a session of the studio.
  '/api/v1/artifacts/',
  '/api/v1/blobs/',
  // The studio's outbox holds sign-in links.
  '/api/v1/admin/mail',
];

// With OGM_IDENTITY_SOURCE=prod the studio holds a copy of prod's accounts, allow list and grants (#3322), so the
// routes that write them refuse here; the copy changes only through the sync.
export const identityWriteRoutes: readonly (readonly [method: string, path: string])[] = [
  ['PATCH', '/api/v1/me/name'],
  ['POST', '/api/v1/admin/users'],
  ['PATCH', '/api/v1/admin/users/:email'],
  ['DELETE', '/api/v1/admin/users/:email'],
  ['POST', '/api/v1/admin/users/:email/invite'],
  ['PUT', '/api/v1/games/:gameId/access/:email'],
  ['DELETE', '/api/v1/games/:gameId/invited/:email'],
  ['PUT', '/api/v1/games/:gameId/owners/:userId'],
  ['DELETE', '/api/v1/games/:gameId/owners/:userId'],
  ['POST', '/api/v1/invites'],
  ['POST', '/api/v1/invites/:token/accept'],
  ['DELETE', '/api/v1/invites/:id'],
  ['DELETE', '/api/v1/admin/invites/:id'],
  ['POST', '/api/v1/admin/games/:id/early-access'],
  ['PUT', '/api/v1/admin/games/:id/early-access/:userId'],
  ['DELETE', '/api/v1/admin/games/:id/early-access/:userId'],
];

export const identityFromProd = (c: Context<ApiBindings>) => c.json({ error: 'identity_from_prod' }, 409);
