import { createElement, useRef } from 'react';
import { defineComposer, type AiurComposer as ComposerElement } from '@aiur/conversation';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { destroy, init, setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { expect, it, vi } from 'vitest';
import { FocusZone } from '../../lib/input';
import { EditorComposerFocus } from './EditorComposerFocus';

function TestComposer() {
  const composerRef = useRef<ComposerElement>(null);
  return (
    <FocusZone id="editor-chat">
      {createElement('aiur-composer', { ref: composerRef })}
      <EditorComposerFocus composerRef={composerRef} open />
    </FocusZone>
  );
}

it('routes spatial focus to the available shadow control as the composer changes', async () => {
  defineComposer();
  init({ shouldFocusDOMNode: true });
  try {
    const { container } = render(<TestComposer />);
    const composer = container.querySelector('aiur-composer')!;
    const shadow = composer.shadowRoot!;
    const mic = shadow.querySelector('[part="mic"]');
    const send = shadow.querySelector('[part="send"]');
    // Keep the buttons nearest the origin so zone entry tests their registration.
    Object.defineProperty(shadow.querySelector('textarea'), 'offsetLeft', { value: 60 });
    await act(async () => {
      composer.adapters = { dictation: { start: async () => ({ stop: async () => '' }) } };
    });
    act(() => setFocus('editor-chat'));
    expect(shadow.activeElement).toBe(mic);

    await act(async () => {
      composer.adapters = {};
      composer.value = 'Edit the cellar';
    });
    act(() => setFocus('editor-chat'));
    expect(shadow.activeElement).toBe(send);
  } finally {
    cleanup();
    destroy();
  }
});

it('moves spatial focus from a directly focused textarea to the Voice button', async () => {
  defineComposer();
  init({ shouldFocusDOMNode: true });
  try {
    const { container } = render(<TestComposer />);
    const composer = container.querySelector('aiur-composer')!;
    const shadow = composer.shadowRoot!;
    const input = shadow.querySelector('textarea')!;
    const mic = shadow.querySelector<HTMLButtonElement>('[part="mic"]')!;
    await act(async () => {
      composer.adapters = { dictation: { start: async () => ({ stop: async () => '' }) } };
    });
    vi.spyOn(input, 'offsetLeft', 'get').mockReturnValue(20);
    vi.spyOn(input, 'offsetWidth', 'get').mockReturnValue(120);
    vi.spyOn(mic, 'offsetLeft', 'get').mockReturnValue(145);
    act(() => input.focus());
    expect(shadow.activeElement).toBe(input);

    fireEvent.keyDown(input, { key: 'ArrowRight', composed: true });
    expect(shadow.activeElement).toBe(mic);
  } finally {
    cleanup();
    destroy();
  }
});
