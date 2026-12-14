import type { AiurClient, Decision, DecisionMedia } from '@ogm/aiur-client';
import { MediaMeta, type MediaMeta as MediaMetaValue } from '@ogm/contracts';
import { basename, dirname, extname } from 'node:path';
import type { BlobHash } from '@ogm/blob-store';
import type { CommandOption } from '@ogm/contracts';
import sharp from 'sharp';

import type { MediaSigner } from '../build-chat/store.js';
import type { AppDeps } from '../app/types.js';
import { pathMedia, type MediaScope } from './path-media.js';
import { fetchExternalMedia } from './external-media.js';

// A Command no job owns carries its option media in aiur's public projection: an outside https file is a `url` locator
// (a clip's poster can be one too), and a file on the aiur host is an `attachment` only the supervisor token can read.
// Every such file is copied once into the blob store and signed exactly like a job Command's media, so the browser never
// holds an aiur credential and never loads an outside URL a reader without a session could open (#1910; outside files
// come through external-media.ts, which only reaches public https hosts). Copies are remembered per instance, decision
// and source. The inbox waits a moment for a copy and then lists the option without media while the copy finishes for the next read; a stalled transfer is
// aborted, and a failed copy is tried again only after a while so a broken file is not refetched on every poll.

type OptionMedia = NonNullable<CommandOption['media']>;
type Stored = { hash: BlobHash; width?: number; height?: number };

// aiur's own per-kind ceilings: a video is the largest file it accepts, an animated image the largest still. A still
// measured here is held in memory whole, so it gets the still ceiling; everything else streams into the blob store.
export const MAX_AIUR_MEDIA_BYTES = 250 * 1024 * 1024;
export const MAX_AIUR_IMAGE_BYTES = 25 * 1024 * 1024;

// How long one inbox read waits for a copy, how long a transfer may take, and how long a failure is remembered.
// Mutable for tests only.
export const aiurMediaTiming = { inboxWaitMs: 3_000, copyTimeoutMs: 120_000, retryAfterMs: 5 * 60_000 };
// The outside fetch. Replaceable for tests only.
export const externalMedia = { fetch: fetchExternalMedia };

const KIND: Record<string, OptionMedia['kind']> = {
  image: 'image',
  animated_image: 'image',
  video: 'video',
  audio: 'audio',
};

// The deck sizes a card from width and height; a sample with none (audio, or an item aiur sent without them) gets the
// card size the deck's own fixtures use.
const FALLBACK = { width: 640, height: 360 };

const copies = new WeakMap<AppDeps, Map<string, Promise<Stored>>>();

function dimension(value: number | null | undefined): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

export async function* capped(body: ReadableStream<Uint8Array>, limit: number): AsyncGenerator<Uint8Array> {
  let total = 0;
  for await (const chunk of body) {
    total += chunk.byteLength;
    if (total > limit) throw new Error('aiur media too large');
    yield chunk;
  }
}

type Source =
  | { kind: 'attachment'; value: string }
  | { kind: 'url'; value: string }
  | { kind: 'path'; value: string; scope: MediaScope; version: number };
async function openSource(deps: AppDeps, client: AiurClient, decisionId: string, item: DecisionMedia, source: Source) {
  const signal = AbortSignal.timeout(aiurMediaTiming.copyTimeoutMs);
  if (source.kind === 'attachment') return client.decisionMedia(decisionId, source.value, signal);
  if (source.kind === 'url')
    return externalMedia.fetch(source.value, {
      accept: [`${KIND[item.kind ?? '']}/`],
      maxBytes: MAX_AIUR_MEDIA_BYTES,
      signal,
    });
  return pathMedia(
    deps,
    source.scope,
    source.value,
    item.mime_type ?? 'application/octet-stream',
    MAX_AIUR_MEDIA_BYTES,
  );
}

async function copy(deps: AppDeps, client: AiurClient, decisionId: string, item: DecisionMedia, source: Source) {
  const file = await openSource(deps, client, decisionId, item, source);
  // An outside host's type was checked against the item's kind; a worker-declared type could claim anything.
  const mime = source.kind === 'url' ? file.mime : (item.mime_type ?? file.mime);
  if (KIND[item.kind ?? ''] !== 'image' || (dimension(item.width) && dimension(item.height))) {
    const ref = await deps.blobStore.put(capped(file.body, MAX_AIUR_MEDIA_BYTES), mime);
    return { hash: ref.hash };
  }
  // A still without its size is measured, so its card keeps the picture's shape.
  const chunks: Uint8Array[] = [];
  for await (const chunk of capped(file.body, MAX_AIUR_IMAGE_BYTES)) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  const meta = await sharp(bytes).metadata();
  const ref = await deps.blobStore.put(bytes, mime);
  return { hash: ref.hash, width: meta.width, height: meta.height };
}

async function sidecarMeta(deps: AppDeps, scope: MediaScope, path: string): Promise<MediaMetaValue | undefined> {
  for (const candidate of [`${path}.meta.json`, `${dirname(path)}/recipe.json`, `${dirname(path)}/provenance.json`]) {
    try {
      const file = await pathMedia(deps, scope, candidate, 'application/json', 64 * 1024);
      const value = JSON.parse(await new Response(file.body).text()) as unknown;
      const direct = MediaMeta.safeParse(value);
      if (direct.success) return direct.data;
      const nested =
        value && typeof value === 'object'
          ? (value as Record<string, unknown>)[basename(path, extname(path))]
          : undefined;
      const parsed = MediaMeta.safeParse(nested);
      if (parsed.success) return parsed.data;
    } catch {
      // Missing or invalid sidecars do not prevent the image from being listed.
    }
  }
  return undefined;
}

function stored(deps: AppDeps, client: AiurClient, decisionId: string, item: DecisionMedia, source: Source) {
  let byKey = copies.get(deps);
  if (byKey === undefined) {
    byKey = new Map();
    copies.set(deps, byKey);
  }
  const scopeKey =
    source.kind === 'path'
      ? `${source.scope.owner}/${source.scope.name}/${source.scope.ticket}/${source.version}/${source.scope.workspaceRoot ?? ''}/${source.scope.gamePath ?? ''}`
      : '';
  const key = `${client.baseUrl}\n${decisionId}\n${source.kind}\n${scopeKey}\n${source.value}`;
  let pending = byKey.get(key);
  if (pending === undefined) {
    pending = copy(deps, client, decisionId, item, source);
    byKey.set(key, pending);
    // Logged here, once, because a copy can fail after the read that started it has moved on.
    pending.catch((error: unknown) => {
      deps.log({ event: 'game_command_media_copy_failed', decisionId, error: (error as Error).name });
      setTimeout(() => byKey.delete(key), aiurMediaTiming.retryAfterMs).unref();
    });
  }
  return pending;
}

// A copy still running after the inbox's wait leaves this read without the media; the copy carries on, memoized.
async function withinInboxWait<T>(pending: Promise<T>): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), aiurMediaTiming.inboxWaitMs);
  });
  try {
    return await Promise.race([pending, late]);
  } finally {
    clearTimeout(timer);
  }
}

async function resolveItem(
  deps: AppDeps,
  client: AiurClient,
  decisionId: string,
  version: number,
  item: DecisionMedia,
  sign: MediaSigner,
  scope?: MediaScope,
): Promise<OptionMedia | undefined> {
  const kind = KIND[item.kind ?? ''];
  const locator = item.locator;
  if (kind === undefined || !locator) return undefined;
  const source: Source | undefined =
    locator.kind === 'url' && locator.value
      ? { kind: 'url', value: locator.value }
      : locator.kind === 'attachment' && locator.attachment_id
        ? { kind: 'attachment', value: locator.attachment_id }
        : locator.kind === 'path' && locator.value && scope
          ? { kind: 'path', value: locator.value, scope, version }
          : undefined;
  if (source === undefined) return undefined;
  // A poster on the aiur host is not one of the Command's own items, so aiur's media route does not serve it; only an
  // https poster is copied, beside the clip. A clip without one (or whose poster is still copying) still plays: its
  // `kind` says it is a clip.
  const posterUrl = kind === 'video' && item.poster?.kind === 'url' ? item.poster.value : undefined;
  const posterCopy = posterUrl
    ? withinInboxWait(stored(deps, client, decisionId, { kind: 'image' }, { kind: 'url', value: posterUrl })).catch(
        () => undefined,
      )
    : undefined;
  const measured = await withinInboxWait(stored(deps, client, decisionId, item, source));
  if (measured === undefined) return undefined;
  const url = await sign(measured.hash);
  const posterFile = await posterCopy;
  const poster = posterFile ? await sign(posterFile.hash) : undefined;
  const duration = kind === 'image' ? undefined : item.duration_ms;
  return {
    url,
    ...(poster ? { poster } : {}),
    width: dimension(item.width) ?? dimension(measured.width) ?? FALLBACK.width,
    height: dimension(item.height) ?? dimension(measured.height) ?? FALLBACK.height,
    ...(typeof duration === 'number' && Number.isInteger(duration) && duration >= 0 ? { duration_ms: duration } : {}),
    kind,
  };
}

// The media each option shows, by option id: its first picture or clip (else its first sound), and its first sound
// beside a picture or clip (a character card's portrait with its voice). An item aiur cannot serve leaves its option
// without that media (its copy logs the failure once); it never fails the inbox.
export type ResolvedOptionMedia = {
  media?: OptionMedia;
  audio?: OptionMedia;
  audioClips?: OptionMedia[];
  meta?: MediaMetaValue;
};

export async function optionMediaFromAiur(
  deps: AppDeps,
  client: AiurClient,
  decision: Decision,
  sign: MediaSigner,
  scope?: MediaScope,
): Promise<Map<string, ResolvedOptionMedia>> {
  const resolved = new Map<string, ResolvedOptionMedia>();
  const quietly = async (item: DecisionMedia | undefined) => {
    if (item === undefined) return undefined;
    try {
      return await resolveItem(deps, client, decision.decision_id, decision.version, item, sign, scope);
    } catch {
      // The failed copy was logged once when it failed; every poll in its retry window lands here quietly.
      return undefined;
    }
  };
  await Promise.all(
    decision.options.map(async (option) => {
      // A picture or clip is what the card shows whatever order aiur lists the items in; a sound alone is shown as
      // the card's sample.
      const items = option.media ?? [];
      const visual = items.find(({ kind }) => KIND[kind ?? ''] === 'image' || KIND[kind ?? ''] === 'video');
      const sound = items.find(({ kind }) => KIND[kind ?? ''] === 'audio');
      const shown = visual ?? sound;
      const voice = visual === undefined ? undefined : sound;
      const additional = items.filter((item) => KIND[item.kind ?? ''] === 'audio' && item !== sound).slice(0, 16);
      const [media, audio, ...extra] = await Promise.all([quietly(shown), quietly(voice), ...additional.map(quietly)]);
      const audioClips = extra.filter((item): item is OptionMedia => item !== undefined);
      const locator = shown?.locator;
      const meta =
        locator?.kind === 'path' && locator.value && scope && visual === shown
          ? await sidecarMeta(deps, scope, locator.value).catch(() => undefined)
          : undefined;
      if (media === undefined && audio === undefined && audioClips.length === 0 && meta === undefined) return;
      resolved.set(option.id, {
        ...(media === undefined ? {} : { media }),
        ...(audio === undefined ? {} : { audio }),
        ...(audioClips.length ? { audioClips } : {}),
        ...(meta === undefined ? {} : { meta }),
      });
    }),
  );
  return resolved;
}
