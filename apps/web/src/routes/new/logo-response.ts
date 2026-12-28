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
