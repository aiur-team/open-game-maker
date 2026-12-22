import type { VoiceTarget } from '@ogm/contracts';
import { VoiceClientError } from '@ogm/voice-client';
import type { ApiInit } from '../../lib/api/client';
import { codedError, describeComposerError } from './composer-errors';
import { probeVoice, type ExecutorVoicePoint } from './voice';

/** A journal call needs a fresh call-specific token and, for the Executor, its original point binding. */
export function journalVoiceToken(
  target: VoiceTarget,
  signIn: () => ApiInit['reauthenticate'],
  point?: () => Promise<ExecutorVoicePoint>,
) {
  return async () => {
    try {
      const executorPoint = await point?.();
      const value = await probeVoice(target, { executor_point: executorPoint, reauthenticate: signIn() });
      if (!value.available) throw codedError(value.code ?? 'voice_unavailable', 'Voice is unavailable');
      return value.token;
    } catch (error) {
      const failure = describeComposerError({ action: 'voice', error });
      throw new VoiceClientError(failure.code, failure.message);
    }
  };
}
