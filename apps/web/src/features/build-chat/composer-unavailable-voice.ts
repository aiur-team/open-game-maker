import type { AiurComposer } from '@aiur/conversation';

/** Keep the shared voice control visible when a surface has dictation but no live conversation. */
export function showUnavailableVoice(element: AiurComposer, label: string) {
  const voice = element.shadowRoot!.querySelector<HTMLButtonElement>('[part="voice"]')!;
  voice.dataset.unavailableLabel = label;
  voice.title = label;
  const sync = () => {
    if (voice.hidden) voice.hidden = false;
    if (!voice.disabled) voice.disabled = true;
    if (voice.getAttribute('aria-label') !== label) voice.setAttribute('aria-label', label);
  };
  const observer = new MutationObserver(sync);
  observer.observe(voice, { attributes: true, attributeFilter: ['hidden', 'disabled', 'aria-label'] });
  sync();
  return () => {
    observer.disconnect();
    delete voice.dataset.unavailableLabel;
    voice.removeAttribute('title');
  };
}
