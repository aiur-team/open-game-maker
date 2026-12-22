import type { AiurComposer } from '@aiur/conversation';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';

export function handleComposerKey(event: ReactKeyboardEvent<HTMLElement>) {
  if (event.key !== 'Enter') return;
  const target = event.nativeEvent.composedPath()[0];
  // Keep native shadow buttons operable when the app handles Enter at the window.
  if (target instanceof HTMLButtonElement) event.stopPropagation();
  const active = target instanceof HTMLElement ? target.shadowRoot?.activeElement : null;
  if (active instanceof HTMLButtonElement) {
    event.preventDefault();
    event.stopPropagation();
    active.click();
  }
}

/** Adapts the pinned composer's controls to the app's shared voice layout. */
export function bindComposerVoiceControls(
  element: AiurComposer,
  {
    canDictate,
    microphoneMuted,
    setMuted,
    voiceBusy,
    prepareVoice,
    endCall,
  }: {
    canDictate: boolean;
    microphoneMuted: RefObject<boolean>;
    setMuted(muted: boolean, live: boolean): void;
    voiceBusy(): boolean;
    prepareVoice(): void;
    endCall(): Promise<void> | undefined;
  },
) {
  const microphone = element.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!;
  const close = element.shadowRoot!.querySelector<HTMLButtonElement>('[part="cancel"]')!;
  const voice = element.shadowRoot!.querySelector<HTMLButtonElement>('[part="voice"]')!;
  const send = element.shadowRoot!.querySelector<HTMLButtonElement>('[part="send"]')!;
  const wave = element.shadowRoot!.querySelector<HTMLElement>('[part="waveform"]')!;
  let caption = wave.parentElement!.querySelector<HTMLElement>('[part="voice-caption"]');
  if (!caption) {
    caption = element.ownerDocument.createElement('div');
    caption.className = 'voice-caption';
    caption.setAttribute('part', 'voice-caption');
    caption.setAttribute('aria-live', 'polite');
    const interim = element.ownerDocument.createElement('span');
    interim.className = 'voice-caption-interim';
    caption.append(element.ownerDocument.createElement('span'), interim);
    wave.before(caption);
  }
  const [said, interim] = Array.from(caption.children);

  close.setAttribute('aria-label', 'Close voice');
  close.querySelector('path')?.setAttribute('d', 'M12 5v14M5 12h14');
  const micIcon = microphone.querySelector('svg')!;
  const defaultMicIcon =
    '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>';
  const mutedMicIcon =
    '<path d="M15 10V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 4.9 2.3M5.5 11a6.5 6.5 0 0 0 10.4 5.2M18.5 11a6.4 6.4 0 0 1-.6 2.7M12 17.5V21M4 4l16 16"/>';
  const voiceIcon = voice.querySelector('svg')!;
  voiceIcon.innerHTML = '<path d="M4 12h1M8 8v8M12 5v14M16 8v8M20 12h-1"/>';

  const recording = () => element.hasAttribute('data-recording');
  const isLive = () => element.hasAttribute('data-live-call');
  const active = () => recording() || isLive();
  const setCaption = (text = '', partial = '') => {
    if (said.textContent !== text) said.textContent = text;
    const trailingText = text && partial ? ` ${partial}` : partial;
    if (interim.textContent !== trailingText) interim.textContent = trailingText;
  };
  // A live frame carries the whole turn so far: words the last frame already had are settled, the rest may still change.
  let heard: string[] = [];
  const setLiveCaption = (text: string) => {
    const words = text.split(/\s+/);
    const changed = words.findIndex((word, index) => word !== heard[index]);
    const settled = changed === -1 ? words.length : changed;
    setCaption(words.slice(0, settled).join(' '), words.slice(settled).join(' '));
    heard = words;
  };
  const sync = () => {
    const inVoice = active();
    if (!inVoice) microphoneMuted.current = false;
    const muted = microphoneMuted.current;
    const micLabel = inVoice ? `${muted ? 'Unmute' : 'Mute'} microphone` : 'Voice';
    const setAttribute = (target: Element, name: string, value: string) => {
      if (target.getAttribute(name) !== value) target.setAttribute(name, value);
    };
    const micHidden = !inVoice && !canDictate;
    const micDisabled = element.disabled && !inVoice;
    if (microphone.disabled !== micDisabled) microphone.disabled = micDisabled;
    if (microphone.hidden !== micHidden) microphone.hidden = micHidden;
    if (close.hidden === inVoice) close.hidden = !inVoice;
    if (wave.hidden === inVoice) wave.hidden = !inVoice;
    setAttribute(microphone, 'aria-label', micLabel);
    setAttribute(voice, 'aria-label', 'Talk live');
    setAttribute(send, 'aria-label', 'Send');
    if (inVoice) setAttribute(microphone, 'aria-pressed', String(muted));
    else microphone.removeAttribute('aria-pressed');
    if (micIcon.dataset.muted !== String(muted)) {
      micIcon.innerHTML = muted ? mutedMicIcon : defaultMicIcon;
      micIcon.dataset.muted = String(muted);
    }
    element.toggleAttribute('data-mic-muted', muted);
    if (!inVoice) setCaption();
  };
  const toggleMicrophone = () => {
    microphoneMuted.current = !microphoneMuted.current;
    setMuted(microphoneMuted.current, isLive());
    sync();
  };
  const microphonePress = (event: PointerEvent) => {
    if (!event.composedPath().includes(microphone) || event.button > 0) return;
    if (!active() && !voiceBusy()) return;
    event.preventDefault();
    event.stopPropagation();
    if (active()) toggleMicrophone();
  };
  const controlsClick = (event: MouseEvent) => {
    const path = event.composedPath();
    if (path.includes(microphone)) {
      if (!active() && !voiceBusy()) return;
      event.preventDefault();
      event.stopPropagation();
      if (active() && event.detail === 0) toggleMicrophone();
      return;
    }
    if (path.includes(voice) && recording()) {
      prepareVoice();
      return;
    }
    if (!isLive() || (!path.includes(close) && !path.includes(voice))) return;
    event.stopPropagation();
    const resumeDictation = path.includes(voice);
    void endCall()?.then(() => {
      if (!element.isConnected) return;
      if (resumeDictation) microphone.click();
      else if (element.value || element.attachments.length) element.focus();
      else microphone.focus();
    });
  };
  const observer = new MutationObserver(sync);
  observer.observe(element, {
    attributes: true,
    attributeFilter: ['data-recording', 'data-voice-live', 'data-live-call', 'disabled'],
  });
  for (const control of [microphone, close, voice, wave, send]) {
    observer.observe(control, { attributes: true, attributeFilter: ['hidden', 'aria-label', 'disabled'] });
  }
  sync();
  element.addEventListener('pointerdown', microphonePress, true);
  element.addEventListener('click', controlsClick, true);
  return {
    sync,
    setCaption,
    setLiveCaption,
    toggleMicrophone,
    dispose() {
      observer.disconnect();
      element.removeEventListener('pointerdown', microphonePress, true);
      element.removeEventListener('click', controlsClick, true);
    },
  };
}
