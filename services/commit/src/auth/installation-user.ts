export type Installation = {
  id: number;
  account?: { login?: string; type?: string } | null;
  permissions?: Record<string, string>;
};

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

/*
 * A user access token minted from the code GitHub appended to the App's setup URL. The code is single use and
 * short lived, so a second exchange for the same code answers an `error` field rather than a token.
 */
export async function userTokenFor(
  boundedFetch: typeof fetch,
  oauth: { clientId: string; clientSecret: string },
  code: string,
): Promise<string | null> {
  const response = await boundedFetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: oauth.clientId, client_secret: oauth.clientSecret, code }),
  });
  if (!response.ok) throw new Error(`GitHub OAuth code exchange failed (${response.status})`);
  const body = (await response.json().catch(() => null)) as { access_token?: unknown; error?: unknown } | null;
  if (typeof body?.access_token === 'string' && body.access_token.length > 0) return body.access_token;
  // A spent or forged code is a refusal, not an outage: GitHub answers with an `error` field, never a 5xx.
  if (typeof body?.error === 'string') return null;
  throw new Error('GitHub OAuth code exchange returned no token');
}
