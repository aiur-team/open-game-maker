import { speak, type SpeakHandle, type SpeakOptions } from '@ogm/voice-client';

type PlaybackCallbacks = Pick<SpeakOptions, 'onEnd' | 'onError'>;
type Entry = { owner: symbol; text: string } & PlaybackCallbacks;
type Playback = { entry: Entry; handle?: SpeakHandle; read: number };
const queue: Entry[] = [];
let current: Playback | undefined;

function next() {
  if (current || !queue.length) return;
  const entry = queue.shift()!;
  const playback: Playback = { entry, read: 0 };
  current = playback;
  try {
    playback.handle = speak(entry.text, {
      onError: entry.onError,
      onProgress: (read) => {
        playback.read = read;
      },
      onEnd: () => {
        if (current !== playback) return;
        current = undefined;
        if (!queue.some((queued) => queued.owner === entry.owner)) entry.onEnd?.();
        next();
      },
    });
  } catch {
    if (current === playback) current = undefined;
    entry.onError?.('failed');
    next();
  }
}

/**
 * How far the text being read aloud has got, in characters rather than seconds: a reply's caption only needs the share
 * that was heard (useSpokenCaption).
 */
export function speechProgress(text: string): { played: number; received: number } | undefined {
  // Only speech that says `text`: an earlier reply still being read, or a line read after it, doesn't count.
  if (!text) return undefined;
  if (current?.entry.text.startsWith(text))
    return { played: Math.min(current.read, text.length), received: text.length };
  if (queue.some((entry) => entry.text.startsWith(text))) return { played: 0, received: text.length };
  return undefined;
}

export function enqueueSpeech(owner: symbol, text: string, callbacks?: PlaybackCallbacks) {
  queue.push({ owner, text, ...callbacks });
  next();
}

export function cancelSpeech(owner: symbol) {
  for (let index = queue.length - 1; index >= 0; index--) {
    if (queue[index]?.owner === owner) queue.splice(index, 1);
  }
  if (current?.entry.owner !== owner) return;
  const playback = current;
  current = undefined;
  playback.handle?.cancel();
  queueMicrotask(next);
}
