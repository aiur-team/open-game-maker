import { afterEach, describe, expect, it, vi } from 'vitest';

import { dictateNewGameTurn, prepareNewGameVoice } from '../src/qa-new-game-voice.js';
import { dictateOn, installFakeMic } from '../src/qa-voice-e2e.js';

vi.mock('../src/qa-voice-e2e.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/qa-voice-e2e.js')>()),
  dictateOn: vi.fn(),
}));

afterEach(() => vi.restoreAllMocks());

type Page = Parameters<typeof dictateNewGameTurn>[0];
const path = '/api/v1/jobs/draft%3Ad_real/chat';
const transcript = 'Make the sky blue.';
const final = JSON.stringify({ type: 'transcript', kind: 'final', text: transcript });
const ended = JSON.stringify({ type: 'ended' });

function voicePage(frames: string[]) {
  const container = {};
  let observe!: (socket: object) => void;
  const page = {
    locator: vi.fn(() => container),
    on: vi.fn((_event: string, callback: typeof observe) => {
      observe = callback;
    }),
    waitForTimeout: vi.fn(),
  };
  vi.mocked(dictateOn).mockImplementation(async () => {
    observe({
      url: () => 'https://example.test/ws/voice?mode=dictate',
      on: (_event: string, handler: (frame: { payload: string }) => void) => {
        for (const payload of frames) handler({ payload });
      },
    });
    return transcript;
  });
  return { page: page as unknown as Page, container };
}

describe('New Game voice proof', () => {
  it('installs the recorded speech for the actual browser origin', async () => {
    const context = { grantPermissions: vi.fn(), addInitScript: vi.fn() };
    const page = { context: () => context } as unknown as Page;
    await prepareNewGameVoice(page, 'https://example.test');
    expect(context.grantPermissions).toHaveBeenCalledWith(['local-network-access'], { origin: 'https://example.test' });
    const [script, clips] = context.addInitScript.mock.calls[0]!;
    expect(script).toBe(installFakeMic);
    expect(Buffer.from(clips.dictate, 'base64').subarray(0, 4).toString()).toBe('RIFF');
  });

  it('returns the submitted dictation after the actual draft chat and voice socket settle', async () => {
    const { page, container } = voicePage([final, ended]);
    await expect(dictateNewGameTurn(page, path)).resolves.toBe(transcript);
    expect(dictateOn).toHaveBeenCalledWith(page, container, [path], 60_000, expect.any(Function));
  });

  it('rejects submitted text where the voice socket never ended', async () => {
    const { page } = voicePage([final]);
    vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(60_001);
    await expect(dictateNewGameTurn(page, path)).rejects.toThrow('New Game dictation socket did not settle cleanly');
  });
});
