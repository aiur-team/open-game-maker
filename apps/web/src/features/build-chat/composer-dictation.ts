import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import type { Dictation } from '@ogm/voice-client';
import type { RefObject } from 'react';

import { codedError } from './composer-errors';

type Options = {
  dictation: Dictation;
  element: ComposerElement;
  input?: HTMLTextAreaElement | null;
  activeDictation: RefObject<Dictation | undefined>;
  dictationFailed: RefObject<boolean>;
  cancelDictation: RefObject<(() => void) | undefined>;
  microphoneMuted: RefObject<boolean>;
  setCaption(settled?: string, interim?: string): void;
  setError(message: string): void;
};

export function composerDictationStart({
  dictation,
  element,
  input,
  activeDictation,
  dictationFailed,
  cancelDictation,
  microphoneMuted,
  setCaption,
  setError,
}: Options): NonNullable<NonNullable<ComposerElement['adapters']>['dictation']>['start'] {
  return async ({ onPartial, onLevel }) => {
    activeDictation.current = dictation;
    setError('');
    setCaption();
    const replacesDraft = input?.selectionStart === 0 && input.selectionEnd === input.value.length;
    let hadDictationText = false;
    let stopRequested = false;
    let resolveCancelled: () => void = () => {};
    let cleanup: () => void = () => {};
    let offLevel = () => {};
    const result = new Promise<string>((resolve, reject) => {
      resolveCancelled = () => {
        cleanup();
        resolve('');
      };
      const offTranscript = dictation.on('transcript', (value) => {
        if (value.kind !== 'final') {
          hadDictationText = Boolean(value.text.trim());
          onPartial(value.text);
          setCaption(value.settled, value.interim ?? value.text);
          // The vendor updates the textarea value without firing an input event.
          element.dispatchEvent(new Event('input'));
          return;
        }
        // An appended transcript still leaves the unconfirmed words in the draft.
        if (replacesDraft && value.text.trim()) dictationFailed.current = false;
        cleanup();
        resolve(value.text);
      });
      const offError = dictation.on('error', (value) => {
        // The composer tries to send the remaining draft even if stopping dictation failed.
        dictationFailed.current ||= hadDictationText || stopRequested || value.code === 'dictation_interrupted';
        cleanup();
        reject(codedError(value.code, value.message));
        // Stop without posting so an interrupted transcript can be reviewed.
        if (element.hasAttribute('data-recording'))
          element.shadowRoot?.querySelector<HTMLButtonElement>('[part="stop"]')?.click();
      });
      cleanup = () => {
        offTranscript();
        offError();
        offLevel();
        if (activeDictation.current === dictation) activeDictation.current = undefined;
      };
    });
    offLevel = dictation.on('level', (level) => onLevel(microphoneMuted.current ? 0 : level));
    // The microphone or token can fail before the user releases the button.
    void result.catch(() => {});
    cancelDictation.current = () => {
      dictation.cancel();
      cleanup();
      resolveCancelled();
    };
    dictation.pressStart();
    return {
      stop: () => {
        stopRequested = true;
        dictation.pressEnd();
        return result;
      },
      cancel: () => cancelDictation.current?.(),
    };
  };
}
