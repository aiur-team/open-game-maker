import { afterEach, describe, expect, it, vi } from 'vitest';

import { journalVoiceToken } from './composer-live-token';
import { connectDictation, probeVoice, voiceReconnectToken, type BuildVoiceTarget } from './voice';

const target: BuildVoiceTarget = {
  kind: 'build',
  game_id: 'g_1',
  job_id: 'j_1',
  ticket: '57',
  creator_id: 'u_1',
};

afterEach(() => vi.unstubAllGlobals());

describe('probeVoice', () => {
  it('maps the wire expiry field to the client shape', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            token: 'voice-token',
            url: 'wss://voice.example.test',
            expires_at: '2026-11-01T10:00:00Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    await expect(probeVoice(target)).resolves.toEqual({
      available: true,
      token: 'voice-token',
      url: 'wss://voice.example.test',
      expiresAt: '2026-11-01T10:00:00Z',
    });
  });

  it('treats a 503 token probe as unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 503 })));
    await expect(probeVoice(target)).resolves.toEqual({ available: false, code: 'api_503' });
  });

  it('says so when an admin has stopped voice', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: 'paused_by_admin' }, { status: 503 })));
    await expect(probeVoice(target)).resolves.toEqual({ available: false, code: 'paused_by_admin' });
  });

  it('requests fresh sign-in for an explicit voice start while background probes stay silent', async () => {
    const assign = vi.fn();
    const dispatchEvent = vi.fn();
    const executor = { kind: 'executor', game_id: 'core', creator_id: 'u_1' } as const;
    vi.stubGlobal('window', { location: { pathname: '/all', search: '', hash: '', assign }, dispatchEvent });
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: 'fresh_sign_in_required' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetch);

    await expect(probeVoice(executor)).rejects.toMatchObject({ status: 401 });
    expect(assign).not.toHaveBeenCalled();
    expect(dispatchEvent).not.toHaveBeenCalled();

    await expect(probeVoice(executor, { reauthenticate: true })).rejects.toMatchObject({ status: 401 });
    expect(assign).toHaveBeenCalledExactlyOnceWith('/signin?next=%2Fall&reauth=1');
    expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'ogm:fresh-sign-in-required' }));
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/v1/voice/token',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ target: executor }) }),
    );
  });
});

describe('connectDictation', () => {
  it('requests a fresh dictate-scoped connection for the target', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          token: 'dictate-token',
          url: 'wss://voice.example.test?mode=dictate',
          expires_at: '2026-11-01T10:00:00Z',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetch);

    await expect(connectDictation(target)).resolves.toMatchObject({
      token: 'dictate-token',
      url: 'wss://voice.example.test?mode=dictate',
    });
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/voice/dictation-token',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ target }) }),
    );
  });

  it('opens the sign-in page only where no chat can confirm the sign-in', async () => {
    const assign = vi.fn();
    const ask = vi.fn();
    vi.stubGlobal('window', { location: { pathname: '/all', search: '', hash: '', assign }, dispatchEvent: vi.fn() });
    vi.stubGlobal('fetch', async () => Response.json({ error: 'fresh_sign_in_required' }, { status: 401 }));
    await expect(connectDictation(target, { reauthenticate: ask })).rejects.toMatchObject({ status: 401 });
    await expect(journalVoiceToken(target, () => ask)()).rejects.toMatchObject({ code: 'api_401' });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(assign).not.toHaveBeenCalled();
    await expect(connectDictation(target)).rejects.toMatchObject({ status: 401 });
    expect(assign).toHaveBeenCalledExactlyOnceWith('/signin?next=%2Fall&reauth=1');
    // Signed out is not a missing confirmation: the chat has no account to confirm.
    vi.stubGlobal('fetch', async () => Response.json({ error: 'unauthenticated' }, { status: 401 }));
    await expect(connectDictation(target, { reauthenticate: ask })).rejects.toMatchObject({ status: 401 });
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

it('resumes only the original Executor session and reports an expired binding', async () => {
  const target = {
    kind: 'executor' as const,
    game_id: 'core' as const,
    creator_id: 'u_1',
    session_id: 'c2fcd83f-f5fc-42b7-96bd-f272609716a6',
  };
  const fetch = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ error: 'executor_voice_session_expired' }), { status: 409 }));
  vi.stubGlobal('fetch', fetch);
  await expect(voiceReconnectToken(target)).rejects.toMatchObject({ code: 'session_expired' });
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/voice/token',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ target, executor_resume: true }) }),
  );
});
