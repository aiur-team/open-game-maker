import { splitSentences } from './sentences.js';

export interface SpeakOptions {
  lang?: string;
  rate?: number;
  onSentence?: (index: number, sentence: string) => void;
  /** How many characters of `text` have been read: each sentence's start, then each word the voice reaches. */
  onProgress?: (read: number) => void;
  onEnd?: () => void;
  onError?: (code: string) => void;
}

export interface SpeakHandle {
  cancel(): void;
}

export function isSpeechSupported(): boolean {
  return (
    typeof globalThis.speechSynthesis !== 'undefined' && typeof globalThis.SpeechSynthesisUtterance !== 'undefined'
  );
}

export const isSupported = isSpeechSupported;

/** On iOS the first invocation must run inside the tap that starts voice. */
export function unlockSpeech(): void {
  if (!isSpeechSupported()) return;
  try {
    const utterance = new SpeechSynthesisUtterance('.');
    utterance.volume = 0;
    speechSynthesis.speak(utterance);
  } catch {
    // A browser without an available voice can still show the conversation.
  }
}

export function speak(text: string, options: SpeakOptions = {}): SpeakHandle {
  const sentences = splitSentences(text);
  let cancelled = false;
  let index = 0;
  let from = 0;

  // WebKit on Linux never finishes a sentence that starts inside the last one's end event, and the call waits for it.
  const advance = () => {
    index += 1;
    setTimeout(next);
  };
  const next = () => {
    if (cancelled) return;
    const sentence = sentences[index];
    if (sentence === undefined) {
      options.onEnd?.();
      return;
    }

    options.onSentence?.(index, sentence);
    const found = text.indexOf(sentence, from);
    const start = found < 0 ? from : found;
    from = start + sentence.length;
    options.onProgress?.(start);
    const utterance = new SpeechSynthesisUtterance(sentence);
    utterance.onboundary = ({ charIndex }) => {
      if (!cancelled) options.onProgress?.(start + charIndex);
    };
    if (options.lang) utterance.lang = options.lang;
    if (options.rate !== undefined) utterance.rate = options.rate;
    utterance.onend = advance;
    utterance.onerror = ({ error }) => {
      if (cancelled) return;
      options.onError?.(error);
      advance();
    };
    speechSynthesis.speak(utterance);
  };

  if (isSpeechSupported()) {
    next();
  } else {
    queueMicrotask(() => {
      if (cancelled) return;
      if (sentences.length > 0) options.onError?.('unsupported');
      options.onEnd?.();
    });
  }

  return {
    cancel() {
      cancelled = true;
      if (isSpeechSupported()) speechSynthesis.cancel();
    },
  };
}
