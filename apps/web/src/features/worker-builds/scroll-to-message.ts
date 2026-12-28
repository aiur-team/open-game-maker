/** A `ref` for a message that appears below a card: brings it into sight, because the buttons are often the last thing seen. */
export function scrollToMessage(message: HTMLElement | null) {
  message?.scrollIntoView?.({ block: 'nearest' });
}
