import { api, ApiError, type ApiInit } from '../../lib/api/client';

import { pausedByAdmin } from './composer-errors';

import type { VoiceTarget, VoiceTokenRequest } from '@ogm/contracts';
import { VoiceClientError, type DictationConnection, type FrameOf } from '@ogm/voice-client';

export type BuildVoiceTarget = Extract<VoiceTarget, { kind: 'build' }>;
export type ExecutorVoicePoint = VoiceTokenRequest['executor_point'];
export type OpenExecutorVoice = (playback: { onEnd(): void; onError(code: string): void }) => {
  point(): Promise<ExecutorVoicePoint>;
  hasPendingPoint(): boolean;
  delivered(frame: FrameOf<'delivery'>): void;
  close(): void;
};

export type VoiceAvailability =
  { available: true; token: string; url: string; expiresAt: string } | { available: false; code?: string };

type VoiceTokenResponse = { token: string; url: string; expires_at: string };

type ProbeOptions = Omit<VoiceTokenRequest, 'target'> & Pick<ApiInit, 'reauthenticate'> & { signal?: AbortSignal };

export async function probeVoice(
  target: VoiceTarget,
  request: ProbeOptions | AbortSignal = {},
): Promise<VoiceAvailability> {
  const { reauthenticate, signal, ...options } =
    request instanceof AbortSignal ? ({ signal: request } as ProbeOptions) : request;
  try {
    const response = await api<VoiceTokenResponse>('/voice/token', {
      method: 'POST',
      reauthenticate,
      json: { target, ...options },
      signal,
    });
    return { available: true, token: response.token, url: response.url, expiresAt: response.expires_at };
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 503)) return voiceProbeFailure(error);
    throw error;
  }
}

/** A fresh token for a dropped call's one reconnect (#2285): the first token may have expired mid-call. */
export async function voiceReconnectToken(target: VoiceTarget, probe: typeof probeVoice = probeVoice): Promise<string> {
  const resuming = target.kind === 'executor' && Boolean(target.session_id);
  try {
    const voice = resuming ? await probe(target, { executor_resume: true }) : await probe(target);
    if (!voice.available) throw new Error(voice.code ?? 'voice_unavailable');
    return voice.token;
  } catch (error) {
    if (resuming && error instanceof ApiError && error.status === 409)
      throw new VoiceClientError('session_expired', 'The voice session expired. Start another call.');
    throw error;
  }
}

/** Keeps why the token probe failed, so a later voice start can name it. */
export function voiceProbeFailure(error: unknown): VoiceAvailability {
  if (pausedByAdmin(error)) return { available: false, code: 'paused_by_admin' };
  return { available: false, code: error instanceof ApiError ? `api_${error.status}` : 'probe_failed' };
}

export function connectDictation(
  target: VoiceTarget,
  {
    registerBriefing = true,
    reauthenticate = true,
  }: { registerBriefing?: boolean } & Pick<ApiInit, 'reauthenticate'> = {},
): Promise<DictationConnection> {
  const path = registerBriefing ? '/voice/dictation-token' : '/voice/dictation-token?briefing=false';
  return api<VoiceTokenResponse>(path, { method: 'POST', reauthenticate, json: { target } });
}
