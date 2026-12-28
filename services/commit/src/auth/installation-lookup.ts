import { GitHubRequestError } from '../github-request.js';
import type { GitHubInstallations, GitHubRequest } from '../types.js';
import type { Installation } from './installation-user.js';

/** Where the App is installed, asked as the App itself. */
export function installationLookups(
  appRequest: GitHubRequest,
): Required<Pick<GitHubInstallations, 'installationLogin' | 'installedOn'>> {
  return {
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
