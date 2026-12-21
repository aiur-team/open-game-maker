export type Installation = { id: number; account?: { login?: string; type?: string } | null };

export async function installationForUser(
  fetcher: typeof fetch,
  token: string,
  installationId: number,
): Promise<Installation | null> {
  for (let page = 1; ; page += 1) {
    const response = await fetcher(`https://api.github.com/user/installations?per_page=100&page=${page}`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`GitHub user installations failed (${response.status})`);
    const body = (await response.json().catch(() => null)) as { installations?: Installation[] } | null;
    const list = Array.isArray(body?.installations) ? body.installations : [];
    const match = list.find((installation) => installation.id === installationId);
    if (match !== undefined) return match;
    if (list.length < 100) return null;
  }
}
