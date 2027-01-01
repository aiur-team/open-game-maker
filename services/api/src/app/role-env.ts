import { ConfigError, type EnvSpec, type EnvValues, loadEnv } from '@ogm/config';

import { API_ROLES, type ApiRole } from './roles.js';

// Settings that point at the NUC: aiur, the commit service, the builder and intake bots, local roots and the voice host.
// The prod role leaves them out of its spec and refuses to boot when any is set.
export const studioOnlyEnvNames = [
  'AIUR_API_URL',
  'AIUR_API_TOKEN',
  'OGM_CORE_PC_AIUR_URL',
  'OGM_CORE_PC_AIUR_TOKEN',
  'OGM_CORE_PC_REPO',
  'OGM_CORE_BUMP_CORE_REPO',
  'OGM_INTAKE_DIR',
  'OGM_GAMES_ROOT',
  'OGM_INPUT_CHECK_WEBKIT',
  'OGM_NEW_GAME_LOGO_WORKSPACE',
  'OGM_ASSETS_ROOT',
  'OGM_ASSET_WATCH_TOKEN',
  'OGM_COMMIT_INTERNAL_URL',
  'OGM_COMMIT_SERVICE_TOKEN',
  'OGM_QA_AIUR_RELEASE_DIR',
  'OGM_QA_FIRST_PLAYABLE_FILE',
  'OGM_BUILDER_BOT_TOKEN',
  'OGM_BUILDER_BOT_LOGIN',
  'OGM_INTAKE_GITHUB_TOKEN',
  'OGM_INTAKE_BOT_LOGIN',
  'OGM_VOICE_HOST_INTERNAL_URL',
  'OGM_VOICE_INTERNAL_SECRET',
  'OGM_BUILDER_WORKSPACES_ROOT',
  'OGM_COSTS_CLOUDFLARE_TOKEN',
  'OGM_COSTS_RAILWAY_TOKEN',
  'OGM_COSTS_RAILWAY_WORKSPACE_ID',
  'OGM_COSTS_GITHUB_TOKEN',
  'OGM_COSTS_GITHUB_ACCOUNT',
] as const;

type StudioOnlyName = (typeof studioOnlyEnvNames)[number];

// In prod every studio-only name reads `undefined`, so code that needs one narrows on OGM_API_ROLE first.
export type RoleEnv<S extends EnvSpec> =
  | (EnvValues<S> & { readonly OGM_API_ROLE: 'studio' })
  | (EnvValues<Omit<S, StudioOnlyName>> & { readonly [K in StudioOnlyName]?: undefined } & {
      readonly OGM_API_ROLE: 'prod';
    });

type Source = Record<string, string | undefined> | undefined;

function loadApiRole(source: Source): ApiRole {
  const role = loadEnv('api', { OGM_API_ROLE: { kind: 'string', default: 'studio' } }, source).OGM_API_ROLE;
  if (!(API_ROLES as readonly string[]).includes(role)) {
    throw new ConfigError('api', [], [{ name: 'OGM_API_ROLE', reason: 'expected studio or prod' }]);
  }
  return role as ApiRole;
}

// Loads `spec` for OGM_API_ROLE. Prod refuses any studio-only name that is set, then loads the rest of the spec.
export function loadRoleEnv<S extends EnvSpec>(spec: S, source: Source): RoleEnv<S> {
  const role = loadApiRole(source);
  if (role === 'studio') return { ...loadEnv('api', spec, source), OGM_API_ROLE: role };
  const studioOnly: ReadonlySet<string> = new Set(studioOnlyEnvNames);
  const present = loadEnv(
    'api',
    Object.fromEntries(studioOnlyEnvNames.map((name) => [name, { kind: 'string', required: false }])) as EnvSpec,
    source,
  );
  const set = studioOnlyEnvNames.filter((name) => present[name] !== undefined);
  if (set.length > 0) {
    throw new ConfigError(
      'api',
      [],
      set.map((name) => ({ name, reason: 'studio-only, set in the prod role' })),
    );
  }
  const prodSpec = Object.fromEntries(Object.entries(spec).filter(([name]) => !studioOnly.has(name))) as Omit<
    S,
    StudioOnlyName
  >;
  return { ...loadEnv('api', prodSpec, source), OGM_API_ROLE: role };
}
