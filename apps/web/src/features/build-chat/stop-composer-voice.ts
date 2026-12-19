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
