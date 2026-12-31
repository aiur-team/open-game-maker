import { createContext, useContext, type RefObject } from 'react';

/** True while another screen covers the chats inside, as the review screen covers the dock or a task's window another. */
export const ChatCovered = createContext(false);

/** An open request has the message bar's place on the page: its call and dictation end, its draft stays. */
export const ComposerAway = createContext(false);

// End the vendor element's recording state before cancelling its adapter, preserving its latest partial text.
export function stopComposerVoice(
  element: HTMLElement | null,
  voice: { end(): void } | undefined,
  cancel?: () => void,
) {
  voice?.end();
  element?.shadowRoot?.querySelector<HTMLButtonElement>('[part="stop"]')?.click();
  cancel?.();
}

/** The clean-up of a message bar's effect: the call and dictation it holds by then end. */
export const composerVoiceEnd =
  (
    element: RefObject<HTMLElement | null>,
    voice: RefObject<{ end(): void } | undefined>,
    cancel: RefObject<(() => void) | undefined>,
  ) =>
  () =>
    stopComposerVoice(element.current, voice.current, cancel.current);

/** Whether a message bar can be used: it is on the screen, and no open request has its place. */
export const useComposerShown = (isVisible: boolean) => !useContext(ComposerAway) && isVisible;
