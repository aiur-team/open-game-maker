export async function requireHealthyApi(origin: string): Promise<void> {
  const response = await fetch(`${origin}/healthz`);
  if (response.status !== 200) throw new Error(`API health check returned HTTP ${response.status}`);
  const body = (await response.json()) as { ok?: unknown; service?: unknown };
  if (body?.ok !== true || body.service !== 'api') throw new Error('API health check returned an invalid response');
}
