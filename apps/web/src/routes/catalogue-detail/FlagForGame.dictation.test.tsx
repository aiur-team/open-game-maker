import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { takeMicrophone } from '@ogm/voice-client';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { FlagForGame } from './FlagForGame';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// This note uses the browser's own speech input, so it has to take the microphone from a call left running in the dock.
it('takes the microphone for a dictated note, and gives it up when something else starts listening', () => {
  const stop = vi.fn();
  vi.stubGlobal(
    'SpeechRecognition',
    class {
      start() {}
      stop = stop;
    },
  );
  const endCall = vi.fn();
  takeMicrophone(endCall);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FlagForGame asset={{ id: 'a', title: 'Sword', pack: 'Pack' }} onClose={vi.fn()} />
    </QueryClientProvider>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
  expect(endCall).toHaveBeenCalledOnce();
  expect(stop).not.toHaveBeenCalled();

  takeMicrophone(() => {});
  expect(stop).toHaveBeenCalledOnce();
});
