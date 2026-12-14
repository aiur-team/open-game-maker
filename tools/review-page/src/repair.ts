#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';

type Repair = { ticket: number; decision: string; version: number; message_id: string };

/** Read only the two repair settings from a private host env file, without following symlinks. */
export function readRepairConfig(path: string): { url: string; token: string } {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      (stat.mode & 0o077) !== 0 ||
      stat.size > 65536 ||
      (typeof process.getuid === 'function' && stat.uid !== process.getuid())
    )
      throw new Error('Unsafe repair config');
    const settings = new Map<string, string>();
    for (const line of readFileSync(fd, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*(OGM_REVIEW_REPAIR_URL|OGM_REVIEW_REPAIR_TOKEN)=(.*)\s*$/);
      if (!match) continue;
      if (settings.has(match[1]!)) throw new Error('Duplicate repair setting');
      const raw = match[2]!.trim();
      const value: unknown = raw.startsWith('"')
        ? JSON.parse(raw)
        : raw.startsWith("'") && raw.endsWith("'")
          ? raw.slice(1, -1)
          : raw;
      if (typeof value !== 'string') throw new Error('Invalid repair setting');
      settings.set(match[1]!, value);
    }
    return { url: settings.get('OGM_REVIEW_REPAIR_URL') ?? '', token: settings.get('OGM_REVIEW_REPAIR_TOKEN') ?? '' };
  } finally {
    closeSync(fd);
  }
}

/** Send a private, idempotent repair request to the owning Aiur ticket. */
export async function sendRepair(
  input: unknown,
  base: string,
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  if (!input || typeof input !== 'object') throw new Error('Invalid repair request');
  const entry = input as Partial<Repair>;
  if (
    !Number.isSafeInteger(entry.ticket) ||
    entry.ticket! < 1 ||
    !/^dec_[0-9a-f]+$/.test(entry.decision ?? '') ||
    !Number.isSafeInteger(entry.version) ||
    entry.version! < 1 ||
    entry.message_id !== `review-media:${entry.decision}:${entry.version}`
  )
    throw new Error('Invalid repair request');
  const url = new URL(base);
  if (
    url.username ||
    url.password ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  )
    throw new Error('Repair daemon must use HTTPS or loopback HTTP');
  if (!token) throw new Error('Repair daemon credential is unavailable');
  const endpoint = new URL(`/api/v1/${entry.ticket}/messages`, url.origin);
  const body = JSON.stringify({
    text: `Creator review ${entry.decision} has missing or invalid audio. Please restore playable audio for every option and resend the review.`,
    message_id: entry.message_id,
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetcher(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        'content-type': 'application/json',
        origin: url.origin,
        'x-aiur-request': '1',
      },
      body,
    });
    if (!response.ok) throw new Error('Repair request was not accepted');
    const receipt: unknown = await response.json();
    if (!receipt || typeof receipt !== 'object') throw new Error('Invalid repair receipt');
    const {
      outcome,
      request_id: requestId,
      warning,
    } = receipt as { outcome?: unknown; request_id?: unknown; warning?: unknown };
    if (warning !== undefined && warning !== null) throw new Error('Repair request outcome is unknown');
    if (outcome === 'unknown') continue;
    if (outcome !== undefined) throw new Error('Invalid repair receipt');
    if (
      (typeof requestId !== 'string' || !requestId.trim()) &&
      (typeof requestId !== 'number' || !Number.isSafeInteger(requestId))
    )
      throw new Error('Invalid repair receipt');
    return;
  }
  throw new Error('Repair request outcome is unknown');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const config = readRepairConfig(process.argv[3] ?? '');
    await sendRepair(JSON.parse(process.argv[2] ?? ''), config.url, config.token);
    console.log(JSON.stringify({ status: 'accepted' }));
  } catch {
    console.error('Repair request was not confirmed');
    process.exitCode = 1;
  }
}
