import { encodeSaveQrEnvelope, formatSaveQrStaticLink, SAVE_QR_MAX_ENVELOPE_BYTES } from '@gm/device-sync/save-qr';
import { decodeSaveQrStatic, SaveQrCollector } from '@gm/device-sync/save-qr-decode';

import { api, ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';

export const saveClaimPath = '/connect/save-claim';

type Save = NonNullable<ReturnType<typeof decodeSaveQrStatic>>;

export type Claim = {
  payload: string;
  gameId: string;
  slot: Save['slot'];
  at: string;
};

function claimFromSave(save: Save, payload: string): Claim {
  return { payload, gameId: save.game, slot: save.slot, at: save.at };
}

function staticPrefix(): string {
  return `${window.location.origin}${saveClaimPath}#`;
}

export function decodeClaim(payload: string): Claim | null {
  if (payload.length > Math.ceil((SAVE_QR_MAX_ENVELOPE_BYTES * 4) / 3)) return null;
  const prefix = staticPrefix();
  const save = decodeSaveQrStatic(prefix + payload, prefix);
  return save && claimFromSave(save, payload);
}

export function scanClaim(collector: SaveQrCollector, frame: string): Claim | null {
  const save = collector.push(frame);
  if (!save) return null;

  // Both QR transports carry the same canonical signed record. The API accepts its base64url envelope.
  const envelope = encodeSaveQrEnvelope(save);
  const prefix = staticPrefix();
  const link = envelope && formatSaveQrStaticLink(envelope, prefix);
  return link ? claimFromSave(save, link.slice(prefix.length)) : null;
}

export type ClaimResult = { status: 'applied' | 'pending' | 'already_imported'; importId?: string };

export function requestClaim(payload: string, preview: boolean, signal: AbortSignal) {
  return withDeadline(signal, (requestSignal) =>
    api<ClaimResult>('/me/save-claims', {
      method: 'POST',
      cache: 'no-store',
      json: preview ? { payload, preview: true } : { payload },
      signal: requestSignal,
    }),
  );
}

export type ClaimFailure = { message: string; action?: 'retry' | 'preview' | 'sign-in' | 'switch-account' };

export function claimFailure(error: unknown): ClaimFailure {
  if (error instanceof ApiError) {
    const { status, body } = error;
    const code = body && typeof body === 'object' && 'error' in body ? body.error : undefined;
    if (status === 401) return { message: 'Sign in to claim this save.', action: 'sign-in' };
    if (status === 404 && code === 'device_not_found') {
      return { message: 'Sign in with the account paired to this handheld.', action: 'switch-account' };
    }
    if (status === 409 && code === 'web_build_changed') {
      return { message: 'The game was updated. Check this save again.', action: 'preview' };
    }
    if (status >= 400 && status < 500 && status !== 429) {
      return { message: 'This save could not be verified. Try SD or Wi-Fi sync.' };
    }
  }
  return { message: 'Could not reach Open Game Maker. Try again.', action: 'retry' };
}
