const ENCODED_LIMIT = 4 * 1024 * 1024;
const DECODED_LIMIT = 16 * 1024 * 1024;
const retainedBytes = new WeakMap<AudioContext, number>();

export async function loadImportedAudioAsset(
  context: AudioContext,
  win: Window,
  path: string,
  signal: AbortSignal,
): Promise<{ buffer: AudioBuffer; release(): void }> {
  const frame = new URL(win.location.href);
  const source = new URL(path, frame);
  const stagedRoot = new URL('.', frame).pathname;
  if (
    !/^https?:$/.test(source.protocol) ||
    source.origin !== frame.origin ||
    !source.pathname.startsWith(stagedRoot) ||
    source.username ||
    source.password
  ) {
    throw new Error('Imported audio requires a same-origin asset in the staged game directory');
  }
  const response = await win.fetch(source, { signal, redirect: 'error' });
  if (!response.ok || !response.body) throw new Error('Could not load the imported audio asset');
  if (Number(response.headers.get('content-length')) > ENCODED_LIMIT) {
    await response.body.cancel();
    throw new Error('Imported audio asset exceeds the 4 MiB encoded limit');
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > ENCODED_LIMIT) {
        await reader.cancel();
        throw new Error('Imported audio asset exceeds the 4 MiB encoded limit');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const data = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let decoded: AudioBuffer;
  try {
    decoded = await context.decodeAudioData(data.buffer);
  } catch (cause) {
    throw new Error('Could not decode the imported audio asset', { cause });
  }
  signal.throwIfAborted();

  const bytes = decoded.length * decoded.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
  const retained = retainedBytes.get(context) ?? 0;
  if (!Number.isFinite(decoded.duration) || decoded.duration <= 0 || retained + bytes > DECODED_LIMIT) {
    throw new Error('Imported audio exceeds the 16 MiB decoded limit');
  }
  // Give the mirror ready PCM so initial playback does not race its own decode of the encoded asset.
  const buffer = context.createBuffer(decoded.numberOfChannels, decoded.length, decoded.sampleRate);
  for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
    buffer.getChannelData(channel).set(decoded.getChannelData(channel));
  }
  retainedBytes.set(context, retained + bytes);
  let released = false;
  return {
    buffer,
    release() {
      if (released) return;
      released = true;
      const remaining = (retainedBytes.get(context) ?? 0) - bytes;
      if (remaining > 0) retainedBytes.set(context, remaining);
      else retainedBytes.delete(context);
    },
  };
}
