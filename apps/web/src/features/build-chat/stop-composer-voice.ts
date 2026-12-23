import { createContext } from 'react';

/** True while another screen covers the chats inside, as the review screen covers the dock or a task's window another. */
export const ChatCovered = createContext(false);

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
