import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { ScopeTranscript } from './ScopeTranscript';
import type { useScopeSession } from './useScopeSession';

const failedWith = (status: 'limited' | 'unavailable', error: string) =>
  render(
    <ScopeTranscript
      scopeSession={{ turns: [], status, error, tryAgain: vi.fn() } as unknown as ReturnType<typeof useScopeSession>}
      canAnswerCommands={false}
      failed
      suggestionBusy={false}
      suggestionsDisabled={false}
      onSuggestion={vi.fn()}
      confirming={false}
      planReady={false}
      onSignIn={vi.fn()}
    />,
  );

it('says a used-up limit without a Try again that cannot help', () => {
  failedWith('limited', 'Today’s allowance is used up. The limit resets 2 Jan 2027, 08:00.');
  expect(screen.getByRole('alert')).toHaveTextContent('Today’s allowance is used up. The limit resets');
  expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
});

it('keeps Try again for an outage', () => {
  failedWith('unavailable', 'The builder is unavailable right now. Try again later.');
  expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
});
