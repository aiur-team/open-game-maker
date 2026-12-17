import { execFileSync } from 'node:child_process';

import { webDeploymentSha } from './qa-deployment.js';
import { fixedQaEmail } from './qa-multiplayer-room.js';
import { type NewGameQaApi } from './qa-new-game-api.js';
import { assertQaRepositories, sameQaRepo } from './qa-new-game-checks.js';
import type { GitHubRequest } from './qa-new-game-folder-github.js';

const repositoryName = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/u;

export function newGameQaConfig(
  api: Record<string, string>,
  qa: Record<string, string>,
  origin: string,
  apiUrl: string,
) {
  const repo = api.OGM_QA_INSTANCE_REPO;
  const instanceRepo = api.OGM_INSTANCE_REPO;
  if (!repo || !repositoryName.test(repo))
    throw new Error('set OGM_QA_INSTANCE_REPO in api.env to the isolated QA repository');
  if (!instanceRepo || !repositoryName.test(instanceRepo)) throw new Error('set OGM_INSTANCE_REPO in api.env');
  if (sameQaRepo(repo, instanceRepo)) throw new Error('OGM_QA_INSTANCE_REPO must differ from OGM_INSTANCE_REPO');
  const token = api.OGM_INTERNAL_TOKEN;
  if (!token) throw new Error('set OGM_INTERNAL_TOKEN in api.env');
  if (!apiUrl) throw new Error('set OGM_API_PORT in api.env or pass --api');
  if (!origin) throw new Error('set OGM_WEB_PREVIEW_ORIGIN in web.env or pass --origin');
  if (!api.OGM_APP_ORIGIN) throw new Error('set OGM_APP_ORIGIN in api.env for the fixed QA account');
  const { hostname: accountDomain } = new URL(api.OGM_APP_ORIGIN);
  const { OGM_QA_SESSION_COOKIE_NAME: name, OGM_QA_SESSION_COOKIE: value, OGM_QA_SESSION_EXPIRES: expires } = qa;
  if (!name || !value) throw new Error('QA maker session is missing; run ops/bin/ogm-qa-session');
  if (!(Date.parse(expires ?? '') > Date.now()))
    throw new Error('QA maker session has no valid expiry; run ops/bin/ogm-qa-session');
  return {
    repo: repo.toLowerCase(),
    instanceRepo: instanceRepo.toLowerCase(),
    token,
    accountDomain,
    cookie: { name, value },
  };
}

export async function verifyNewGameQaTarget(
  config: ReturnType<typeof newGameQaConfig>,
  addresses: { origin: string; api: string },
  expectedSha: string | undefined,
  api: Pick<NewGameQaApi, 'games'>,
  gitHub: GitHubRequest,
  request: typeof fetch = fetch,
): Promise<string> {
  const sha = await webDeploymentSha(addresses.origin, request);
  if (expectedSha && !sha.startsWith(expectedSha.toLowerCase()))
    throw new Error(`preview is serving ${sha}; use its deployed SHA`);
  assertQaRepositories(await api.games(), config.repo, config.instanceRepo);
  const [previewUser, apiUser] = await Promise.all([
    fixedMakerAt(addresses.origin, config, request),
    fixedMakerAt(addresses.api, config, request),
  ]);
  if (!previewUser) throw new Error('preview session is not the fixed QA maker; run ops/bin/ogm-qa-session');
  if (previewUser !== apiUser) throw new Error('preview and loopback API do not share the fixed QA maker session');
  const repository = (await gitHub('GET', `/repos/${config.repo}`)) as {
    full_name?: unknown;
    private?: unknown;
    permissions?: { push?: unknown };
  } | null;
  if (
    !sameQaRepo(repository?.full_name, config.repo) ||
    repository?.private !== true ||
    repository.permissions?.push !== true
  )
    throw new Error('GitHub credential must have write access to the private QA repository');
  return sha;
}

async function fixedMakerAt(
  address: string,
  config: ReturnType<typeof newGameQaConfig>,
  request: typeof fetch,
): Promise<string | undefined> {
  const me = await request(`${address}/api/v1/me`, {
    headers: { cookie: `${config.cookie.name}=${config.cookie.value}` },
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  const account = (me.ok ? await me.json() : null) as {
    user?: { id?: unknown; email?: unknown };
    capability?: string;
    platformRole?: string;
  } | null;
  if (
    typeof account?.user?.id === 'string' &&
    typeof account.user.email === 'string' &&
    fixedQaEmail(account.user.email, 'maker', config.accountDomain) &&
    account.capability === 'creator' &&
    account.platformRole === 'none'
  )
    return account.user.id;
  return undefined;
}

/** These programs are required to record evidence and clean up anything created by the run. */
export function checkNewGameQaHost(env?: Record<string, string | undefined>): void {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 15_000, env });
  } catch {
    throw new Error('ffmpeg is unavailable on the QA host');
  }
  try {
    const version = execFileSync('systemctl', ['--user', 'show', '--property=Version', '--value'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15_000,
      env,
    }).trim();
    if (!version) throw new Error('empty version');
  } catch {
    throw new Error('QA must run where the host user service manager is reachable');
  }
}
