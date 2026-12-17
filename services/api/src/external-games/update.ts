type Update =
  { status: 'unknown' | 'upToDate' } | { status: 'available'; currentRevision: string; upstreamRevision: string };

const cache = new Map<string, { until: number; result: Promise<Update> }>();
let checks: { at: number; sourceId: number }[] = [];
const shaPattern = /^[a-f0-9]{40}$/u;

async function githubJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'open-game-maker' },
    redirect: 'error',
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok || !response.body) throw new Error('upstream check unavailable');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 512 * 1024) {
      await reader.cancel();
      throw new Error('upstream response too large');
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

async function check(
  upstream: string,
  currentRevision: string,
  sourceId: number,
  importedRevision: string,
): Promise<Update> {
  const [owner, repo] = upstream.split('/');
  const base = `https://api.github.com/repos/${encodeURIComponent(owner!)}/${encodeURIComponent(repo!)}`;
  const repository = await githubJson(base);
  if (!repository || typeof repository !== 'object' || !('id' in repository) || repository.id !== sourceId)
    return { status: 'unknown' };
  if (currentRevision !== importedRevision) {
    const history = await githubJson(`${base}/compare/${importedRevision}...${currentRevision}?per_page=1`);
    if (
      !history ||
      typeof history !== 'object' ||
      !('status' in history) ||
      history.status !== 'ahead' ||
      !('behind_by' in history) ||
      history.behind_by !== 0
    )
      return { status: 'unknown' };
  }
  const commits = await githubJson(`${base}/commits?per_page=1`);
  const head = Array.isArray(commits) && typeof commits[0]?.sha === 'string' ? commits[0].sha : undefined;
  if (!head || !shaPattern.test(head)) throw new Error('invalid upstream revision');
  if (head === currentRevision) return { status: 'upToDate' };
  const comparison = await githubJson(`${base}/compare/${currentRevision}...${head}?per_page=1`);
  if (!comparison || typeof comparison !== 'object' || !('status' in comparison)) throw new Error('invalid comparison');
  if (comparison.status !== 'ahead' || !('ahead_by' in comparison) || !('behind_by' in comparison))
    return { status: 'unknown' };
  if (typeof comparison.ahead_by !== 'number' || comparison.ahead_by < 1 || comparison.behind_by !== 0)
    return { status: 'unknown' };
  return { status: 'available', currentRevision, upstreamRevision: head };
}

/** Collapse concurrent checks and share a bounded anonymous GitHub budget between sources. */
export function checkUpstream(
  upstream: string,
  currentRevision: string,
  sourceId: number,
  importedRevision: string,
): Promise<Update> {
  const key = `${sourceId}:${upstream}@${importedRevision}:${currentRevision}`;
  const now = Date.now();
  const existing = cache.get(key);
  if (existing && existing.until > now) return existing.result;
  checks = checks.filter(({ at }) => at > now - 3_600_000);
  if (checks.length >= 12) return Promise.resolve({ status: 'unknown' });
  if (checks.filter((entry) => entry.sourceId === sourceId && entry.at > now - 300_000).length >= 3)
    return Promise.reject(new Error('upstream check temporarily rate limited'));
  checks.push({ at: now, sourceId });
  if (cache.size >= 100) cache.delete(cache.keys().next().value!);
  const result = check(upstream, currentRevision, sourceId, importedRevision).catch((error: unknown) => {
    if (cache.get(key)?.result === result) cache.delete(key);
    throw error;
  });
  cache.set(key, { until: now + 900_000, result });
  return result;
}
