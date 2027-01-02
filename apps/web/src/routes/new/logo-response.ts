import { api, ApiError, type ApiInit } from '../../lib/api/client';

type LogoOption = { index: number; url: string; meta: { aiGenerated: boolean; source: string } };
export type LogoBatch = { id: string; status: 'pending' | 'ready' | 'failed'; options: LogoOption[]; reason?: string };

export class InvalidLogoResponse extends Error {}
/** The page was refreshed before the service had the message's photo. */
export class PhotoLost extends Error {}

export function needsFreshSignIn(error: unknown) {
  return (
    error instanceof ApiError &&
    error.status === 401 &&
    typeof error.body === 'object' &&
    error.body !== null &&
    'error' in error.body &&
    error.body.error === 'fresh_sign_in_required'
  );
}

export function logoTurnError(error: unknown, batch?: LogoBatch) {
  let reason = batch?.reason;
  if (error instanceof InvalidLogoResponse) reason = 'invalid_response';
  else if (error instanceof PhotoLost) reason = 'photo_lost';
  else if (error instanceof ApiError) {
    if (error.status === 401) reason = 'sign_in';
    else if (error.status === 403) reason = 'not_allowed';
    else if (error.status === 429) reason = 'rate_limited';
    else reason = error.status >= 500 ? 'service_unavailable' : 'generation_failed';
  } else if (error) reason = 'connection';
  return { reason, signInRequired: needsFreshSignIn(error) };
}

export async function logoBatch(path: string, init: ApiInit): Promise<LogoBatch> {
  let value: unknown;
  try {
    value = await api<unknown>(path, init);
  } catch (error) {
    if (error instanceof SyntaxError) throw new InvalidLogoResponse();
    throw error;
  }
  if (!value || typeof value !== 'object') throw new InvalidLogoResponse();
  const batch = value as Partial<LogoBatch>;
  if (
    typeof batch.id !== 'string' ||
    !batch.id ||
    !['pending', 'ready', 'failed'].includes(batch.status ?? '') ||
    !Array.isArray(batch.options) ||
    (batch.status === 'ready' && batch.options.length === 0) ||
    (batch.reason !== undefined && typeof batch.reason !== 'string') ||
    !batch.options.every(
      (option) =>
        option &&
        Number.isInteger(option.index) &&
        typeof option.url === 'string' &&
        option.url.length > 0 &&
        option.meta &&
        typeof option.meta.aiGenerated === 'boolean' &&
        typeof option.meta.source === 'string',
    )
  )
    throw new InvalidLogoResponse();
  return batch as LogoBatch;
}

/** The creator's optional image, sent base64 with one message. */
export type LogoImage = { mime: string; data: string };

export function logoImage(file: File): Promise<LogoImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ mime: file.type, data: String(reader.result).split(',', 2)[1] ?? '' });
    reader.onerror = () => reject(reader.error ?? new Error('The image could not be read'));
    reader.readAsDataURL(file);
  });
}

/** A turn still being taken or drawn. */
export const inFlight = (turn: { status: string; batch?: { status: string } }) =>
  turn.status === 'sending' || turn.batch?.status === 'pending';

export const imageNoun = { logo: 'Logo', background: 'Background' } as const;

/** Why an image was not made, in the maker's words. */
export function failureLine(reason: string | undefined, kind: 'logo' | 'background') {
  const lines: Record<string, string> = {
    not_configured: `${imageNoun[kind]} images are not set up on this server.`,
    paused_by_admin: 'New images are paused by an admin. Try again later.',
    service_unavailable: 'The image service is unavailable right now.',
    hourly_limit: 'You reached the hourly image limit. Try again later.',
    daily_limit: 'The daily image limit has been reached. Try again later.',
    timed_out: `The ${kind} took too long.`,
    invalid_image: `The ${kind} came back unusable.`,
    storage_unavailable: `The ${kind} could not be saved.`,
    not_queued: 'The request could not be started.',
    not_completed: 'The request could not be completed.',
    invalid_response: 'The image service sent an invalid reply.',
    generation_failed: `The ${kind} could not be made.`,
    connection: 'Could not reach the image service. Check your connection.',
    photo_lost: 'Your photo was not sent. Attach it again.',
    not_allowed: 'Your account cannot make images. Ask an administrator for access.',
    rate_limited: 'Too many requests. Try again later.',
    sign_in: 'Sign in again to make images.',
  };
  return (reason && Object.hasOwn(lines, reason) ? lines[reason] : lines.generation_failed)!;
}
