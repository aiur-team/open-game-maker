import { VoiceClientError } from '@ogm/voice-client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { ApiError } from '../../lib/api/client';
import { agentsStartText } from '../energy/LimitReached';
import { codedError, describeComposerError } from './composer-errors';

describe('describeComposerError', () => {
  it.each([
    ['dictation', codedError('mic_denied', 'Microphone permission denied.'), 'Microphone blocked.', 'mic_denied'],
    ['voice', new VoiceClientError('mic_denied', 'Microphone permission denied.'), 'Microphone blocked.', 'mic_denied'],
    [
      'dictation',
      codedError('token_error', 'Dictation could not be authorized (ApiError 403).'),
      'Voice unavailable.',
      'token_error',
    ],
    ['voice', codedError('api_403', 'Voice is unavailable'), 'Voice unavailable.', 'api_403'],
    ['voice', codedError('voice_unavailable', 'Voice is unavailable'), 'Voice unavailable.', 'voice_unavailable'],
    [
      'dictation',
      codedError('unsupported', 'Microphone dictation is unavailable.'),
      'Voice unavailable.',
      'unsupported',
    ],
    ['voice', codedError('paused_by_admin', 'Voice is unavailable'), 'Voice is paused by an admin.', 'paused_by_admin'],
    ['voice', codedError('starting', 'The conversation is starting'), 'Still starting.', 'starting'],
    ['send', codedError('not_sent', 'Message not sent'), 'Message not sent.', 'not_sent'],
    ['send', new ApiError(409, {}), 'Message not sent.', 'api_409'],
    ['upload', new Error('Unsupported attachment'), 'Attachment not added.', 'Error'],
    [
      'voice',
      new VoiceClientError('start_failed', 'Voice session could not start.'),
      'Voice could not start.',
      'start_failed',
    ],
  ] as const)('%s %s', (action, error, text, code) => {
    const failure = describeComposerError({ action, error });
    expect(failure.code).toBe(code);
    expect(failure.text.startsWith(text)).toBe(true);
    // The code is for the report only (#3791).
    expect(failure.text).not.toContain(`${action}: ${code}`);
  });

  const nextDay = agentsStartText(new Date(2026, 11, 25, 14, 5).toISOString());
  it.each([
    ['rate_limited', [24, 14, 5, 0, 0], 'Message limit reached. You can write again at 14:05.'],
    ['conversation_upload_limit', [24, 14, 4, 0, 1], 'Picture limit reached. You can send pictures again at 14:05.'],
    ['conversation_daily_limit', [25, 14, 4, 59, 0], `Message limit reached. You can write again ${nextDay}.`],
  ] as const)('says that %s is a limit, and from which full minute on it is over (#3791)', (code, reset, text) => {
    vi.useFakeTimers({ now: new Date(2026, 11, 24, 13, 50), toFake: ['Date'] });
    onTestFinished(() => void vi.useRealTimers());
    const resetsAt = new Date(2026, 11, ...reset).toISOString();
    const error = new ApiError(429, { error: code, details: { resetsAt } });
    expect(describeComposerError({ action: 'send', error }).text).toBe(text);
  });

  it('says that a limit without a time is a limit', () => {
    for (const body of [{ error: 'rate_limited' }, undefined])
      expect(describeComposerError({ action: 'send', error: new ApiError(429, body) }).text).toBe(
        'Message limit reached. Try again later.',
      );
    const refusal = { error: new ApiError(429, { error: 'rate_limited' }) };
    expect(describeComposerError({ action: 'voice', ...refusal }).text).toBe('Voice could not start.');
    expect(describeComposerError({ action: 'upload', ...refusal }).text).toBe('Attachment not added.');
  });

  it('tells the creator how to allow the microphone in Safari', () => {
    expect(describeComposerError({ action: 'dictation', error: codedError('mic_denied', 'x') }).text).toMatch(
      /Safari.*Microphone/,
    );
  });

  it('reports a cause by name only, never its message', () => {
    const cause = new DOMException('wss://voice.test/?token=secret', 'SecurityError');
    const failure = describeComposerError({
      action: 'voice',
      error: new VoiceClientError('start_failed', 'Voice session could not start.', { cause }),
    });
    expect(failure.message).toBe('Voice session could not start. (cause SecurityError)');
    expect(failure.message).not.toContain('secret');
  });
});
