import { GitHubRequestError } from '../github-request.js';
import type { GitHubApp, GitHubInstallations, GitHubRequest } from '../types.js';
import type { Installation } from './installation-user.js';

/** The App's installation on an account, as GitHub has it now. */
export async function installationOf(
  appRequest: GitHubRequest,
  owner: string,
  signal?: AbortSignal,
): Promise<Installation | undefined> {
  for (let page = 1; ; page += 1) {
    const { data } = await appRequest<Installation[]>('GET /app/installations', {
      per_page: 100,
      page,
      ...(signal ? { request: { signal } } : {}),
    });
    const found = data.find(({ account }) => account?.login?.toLowerCase() === owner.toLowerCase());
    if (found || data.length < 100) return found;
  }
}

/** Where the App is installed, asked as the App itself. */
export function installationLookups(
  appRequest: GitHubRequest,
): Required<Pick<GitHubInstallations, 'installationLogin' | 'installedOn'> & Pick<GitHubApp, 'administers'>> {
  return {
    async administers(owner: string, signal?: AbortSignal): Promise<boolean> {
      return (await installationOf(appRequest, owner, signal))?.permissions?.administration === 'write';
    },
    async installationLogin(installationId: number): Promise<string | null> {
      try {
        const response = await appRequest<Installation>('GET /app/installations/{installation_id}', {
          installation_id: installationId,
        });
        return response.data?.account?.login ?? null;
      } catch (error) {
        if (error instanceof GitHubRequestError && error.status === 404) return null;
        throw error;
      }
    },
    async installedOn(owner: string, name: string, signal?: AbortSignal): Promise<boolean> {
      try {
        await appRequest('GET /repos/{owner}/{repo}/installation', { owner, repo: name, request: { signal } });
        return true;
      } catch (error) {
        if (error instanceof GitHubRequestError && error.status === 404) return false;
        throw error;
      }
    },
  };
}
