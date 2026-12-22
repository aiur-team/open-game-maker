import type { AiurComposer as ComposerElement } from '@aiur/conversation';

/** The draft belongs to the composer until its opening turn is confirmed. */
export function openingVoiceTurn(
  element: ComposerElement,
  original: string,
  message: string,
  onFinish: () => void,
  onUnknown: (guidance?: string) => void,
) {
  let pending = Boolean(message);
  let attempted = false;
  const restore = () => {
    if (pending && original && element.isConnected)
      element.value = [original, element.value.trim()].filter(Boolean).join(' ');
    pending = false;
  };
  const unknown = (guidance?: string) => {
    pending = false;
    onUnknown(guidance);
  };
  return {
    pending: () => pending,
    attempted: () => attempted,
    restore,
    unknown,
    finish() {
      pending = false;
      onFinish();
    },
    begin(send: () => void) {
      if (!pending || attempted) return;
      attempted = true;
      send();
    },
    end(guidance?: string) {
      if (pending && attempted) unknown(guidance);
      else restore();
    },
  };
}
