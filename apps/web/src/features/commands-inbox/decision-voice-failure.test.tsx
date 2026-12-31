import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { VoiceClient } from '@ogm/voice-client';

import { DecisionVoice } from './decision-voice';

const apiFetch = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  apiFetch,
}));

afterEach(cleanup);

// The server then shows the queued product questions as cards until voice works again (#4919).
it('tells the server when a question session cannot start', async () => {
  const client = {
    on: vi.fn(() => () => undefined),
    startFromGesture: vi.fn().mockRejectedValue(new Error('provider refused')),
    end: vi.fn(),
  } as unknown as VoiceClient;
  render(
    <DecisionVoice
      target={{ kind: 'questions', game_id: 'g_1', creator_id: 'u_1' }}
      autoStart
      onLive={vi.fn()}
      onSpeaking={vi.fn()}
      onHeard={vi.fn()}
      probe={vi.fn().mockResolvedValue({ available: true, token: 't', url: 'wss://voice.example.test', expiresAt: '' })}
      createVoiceClient={() => client}
    />,
  );

  await waitFor(() =>
    expect(apiFetch).toHaveBeenCalledWith(
      '/voice/client-error',
      expect.objectContaining({ json: expect.objectContaining({ action: 'voice', target_kind: 'questions' }) }),
    ),
  );
});
