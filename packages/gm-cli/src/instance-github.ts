import { spawnSync } from 'node:child_process';

import { CommandError, UsageError, type GmContext } from './command.js';

/** gh takes a token from the environment over its own sign-in, and then signing in again changes nothing. */
function tokenFix(ctx: GmContext): string | undefined {
  const name = ['GH_TOKEN', 'GITHUB_TOKEN'].find((variable) => ctx.env?.[variable]);
  return name && `replace ${name} with a token that has the scopes repo and workflow, or unset it`;
}
export const signInFix = (ctx: GmContext) => tokenFix(ctx) ?? 'gh auth login';
export const scopesFix = (ctx: GmContext) =>
  `${tokenFix(ctx) ?? 'gh auth refresh -h github.com -s repo,workflow'}, then run this again`;

type Answer = { status: number; scopes: string[]; body: unknown };
export type InstanceRemote = { full_name: string; private: boolean; description: string | null };

/** One call as the account signed in to `gh`; a string says why there is no account. Its token never passes through here. */
function call(ctx: GmContext, method: string, path: string, fields: string[] = []): Answer | string {
  const args = ['api', '--hostname', 'github.com', '--include', '--method', method, path, ...fields];
  const result = spawnSync('gh', args, {
    env: { ...ctx.env, GH_PROMPT_DISABLED: '1' },
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return 'gh is not installed';
  /* gh's own exit code for "no account". */
  if (result.status === 4) return 'gh is not signed in to GitHub';
  const answer = /^HTTP\/\S+ (\d{3})([\s\S]*?)\r?\n\r?\n([\s\S]*)$/u.exec(result.stdout ?? '');
  if (!answer) throw new CommandError('GitHub did not answer; check the network and run this again');
  const scopes = /^x-oauth-scopes:(.*)$/imu.exec(answer[2]!)?.[1] ?? '';
  let body: unknown = null;
  try {
    body = JSON.parse(answer[3]!);
  } catch {
    /* An error page; the status says enough. */
  }
  const names = scopes.split(',').map((scope) => scope.trim());
  return { status: Number(answer[1]), scopes: names.filter(Boolean), body };
}

const said = ({ status, body }: Answer): string => {
  const { message, errors } = (body ?? {}) as { message?: string; errors?: { message?: string }[] };
  return [`GitHub answered ${status}`, message, ...(errors ?? []).map((error) => error.message)]
    .filter(Boolean)
    .join(': ');
};

function request(ctx: GmContext, method: string, path: string, fields?: string[]): Answer {
  const answer = call(ctx, method, path, fields);
  if (typeof answer === 'string') throw new UsageError(answer, 'gh auth login');
  return answer;
}

/** The body, or undefined when GitHub shows nothing there. */
function read<T>(ctx: GmContext, path: string): T | undefined {
  const answer = request(ctx, 'GET', path);
  if (answer.status === 200) return answer.body as T;
  /* 422: a commit id that this repository does not know; 409: a repository without a commit. */
  if ([404, 409, 422].includes(answer.status)) return undefined;
  throw new CommandError(`cannot read ${path}: ${said(answer)}`);
}

export const remoteRepository = (ctx: GmContext, repository: string) =>
  read<InstanceRemote>(ctx, `repos/${repository}`);
export const hasMain = (ctx: GmContext, repository: string) =>
  read(ctx, `repos/${repository}/branches/main`) !== undefined;
export const hasCommit = (ctx: GmContext, repository: string, sha: string) =>
  read(ctx, `repos/${repository}/commits/${sha}`) !== undefined;

/** The signed-in account, or why there is none. */
export function githubAccount(ctx: GmContext): { login: string; scopes: string[] } | string {
  const answer = call(ctx, 'GET', 'user');
  if (typeof answer === 'string') return answer;
  if (answer.status === 401)
    throw new UsageError('GitHub no longer accepts the sign-in of gh', `${signInFix(ctx)}, then run this again`);
  if (answer.status !== 200) throw new CommandError(`cannot read the GitHub account: ${said(answer)}`);
  return { login: (answer.body as { login: string }).login, scopes: answer.scopes };
}

/** Only some tokens list their scopes; for the others GitHub's answer to the create and the upload tells. */
export function checkScopes(ctx: GmContext, scopes: string[]): void {
  const missing = ['repo', 'workflow'].filter((scope) => scopes.length > 0 && !scopes.includes(scope));
  if (missing.length > 0)
    throw new UsageError(`the GitHub sign-in of gh lacks the permission ${missing.join(' and ')}`, scopesFix(ctx));
}

export function createRemote(ctx: GmContext, login: string, repository: string, description: string): void {
  const [owner, name] = repository.split('/') as [string, string];
  const own = owner.toLowerCase() === login.toLowerCase();
  const answer = request(ctx, 'POST', own ? 'user/repos' : `orgs/${owner}/repos`, [
    ...['-f', `name=${name}`, '-f', `description=${description}`],
    ...['-F', 'private=true', '-F', 'auto_init=false'],
  ]);
  if (answer.status === 201) return;
  if (answer.status === 422 && said(answer).includes('name already exists'))
    throw new UsageError(
      `the name ${repository} is taken by a repository that ${login} cannot see`,
      'pass --name <another name>',
    );
  if (answer.status === 403 || answer.status === 404)
    throw own
      ? new UsageError(`the GitHub sign-in of gh may not create repositories (${said(answer)})`, scopesFix(ctx))
      : new UsageError(
          `${login} may not create repositories in the organization ${owner}, or there is none (${said(answer)})`,
          `ask an owner of ${owner} to allow it, or leave out --org to use ${login}`,
        );
  throw new CommandError(`cannot create ${repository}: ${said(answer)}`);
}
