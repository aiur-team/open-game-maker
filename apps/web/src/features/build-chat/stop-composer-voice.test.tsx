import { render } from '@testing-library/react';
import { useEffect } from 'react';
import { expect, it, vi } from 'vitest';

import { ComposerAway, composerVoiceEnd, useComposerShown } from './stop-composer-voice';

const [end, cancel] = [vi.fn(), vi.fn()];
const refs = [{ current: null }, { current: { end } }, { current: cancel }] as const;

function Bar({ isVisible = true }: { isVisible?: boolean }) {
  useEffect(() => composerVoiceEnd(...refs), [useComposerShown(isVisible)]);
  return null;
}

it('ends a call and dictation when an open request takes the message bar’s place, or the bar leaves', () => {
  const bar = (away: boolean, isVisible = true) => (
    <ComposerAway value={away}>
      <Bar isVisible={isVisible} />
    </ComposerAway>
  );
  const { rerender } = render(bar(false));
  rerender(bar(false));
  expect(end).not.toHaveBeenCalled();
  rerender(bar(true));
  expect(end).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
  rerender(bar(false));
  end.mockClear();
  rerender(bar(false, false));
  expect(end).toHaveBeenCalledOnce();
});
