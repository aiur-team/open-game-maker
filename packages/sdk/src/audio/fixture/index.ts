import { createAudio, SpokenText, type GmAudio } from '../index.js';
import { indexMp3 } from '../mp3.js';
import { MusicStream } from '../stream.js';

declare global {
  interface Window {
    __audio: GmAudio;
    __playNarration(): Promise<{ sentences: string[]; audioMs: number }>;
  }
}

window.__audio = createAudio({
  rng: () => 0.5,
  resolveUrl: (id) => `/audio/${id}.mp3`,
});

window.__playNarration = async () => {
  const sentences: string[] = [];
  const spoken = await SpokenText.load({
    key: 'fixture',
    audioUrl: '/audio/hello.opus',
    alignmentUrl: '/audio/hello.alignment.json',
  });
  const clock = window.__audio.context;
  return new Promise((resolve) => {
    let started = clock.currentTime;
    spoken.play({
      onSentence: (index, sentence) => {
        if (index === 0) started = clock.currentTime;
        sentences.push(sentence);
      },
      onEnd: () => resolve({ sentences, audioMs: (clock.currentTime - started) * 1000 }),
    });
  });
};

declare global {
  interface Window {
    __streamSeams(): Promise<{ first: number; seams: number[]; later: number; peak: number }>;
  }
}

/* The streamed track as a real engine renders it (pieces decoded and resampled 44.1 -> 48 kHz one by one, scheduled
 * back to back) against the whole track decoded at once. A sine repeated to 36 s makes any seam error stand out. */
window.__streamSeams = async () => {
  const RATE = 48_000;
  const sine = await fetch('/audio/sine.mp3').then((response) => response.arrayBuffer());
  const index = indexMp3(sine)!;
  const frames = new Uint8Array(sine, index.offsets[0], index.offsets.at(-1)! - index.offsets[0]!);
  const copies = Math.ceil((36 * index.sampleRate) / ((index.offsets.length - 1) * index.samplesPerFrame));
  const track = new Uint8Array(frames.length * copies);
  for (let i = 0; i < copies; i += 1) track.set(frames, i * frames.length);

  const seconds = 34;
  const offline = new OfflineAudioContext(1, seconds * RATE, RATE);
  const voice = await MusicStream.open(track.slice().buffer)!.prepare(offline);
  const at = 0.1;
  voice.start(offline.destination, at);
  // Let the stream decode and schedule between short renders, as it would while a live context plays.
  for (let t = 2; t < seconds; t += 2) {
    void offline.suspend(t).then(() => setTimeout(() => void offline.resume(), 700));
  }
  const heard = (await offline.startRendering()).getChannelData(0).subarray(Math.ceil(at * RATE));
  const whole = (await new OfflineAudioContext(1, 1, RATE).decodeAudioData(track.slice().buffer)).getChannelData(0);

  const residual = (lag: number, from: number, to: number) => {
    let worst = 0;
    for (let i = from; i < to; i += 1) worst = Math.max(worst, Math.abs(heard[i]! - (whole[i + lag] ?? 0)));
    return worst;
  };
  let lag = 0;
  for (let l = -2048; l <= 2048; l += 1) if (residual(l, RATE, RATE + 4800) < residual(lag, RATE, RATE + 4800)) lag = l;
  // The first piece sets how closely a piece decode matches the whole one; every seam and later piece must match as well.
  const first = residual(lag, RATE, 4 * RATE - 2400);
  const seams = [4, 16, 28].map((s) => residual(lag, s * RATE - 2400, s * RATE + 2400));
  const later = Math.max(
    residual(lag, 4 * RATE + 2400, 16 * RATE - 2400),
    residual(lag, 16 * RATE + 2400, 28 * RATE - 2400),
  );
  const peak = whole.subarray(RATE, 2 * RATE).reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  return { first, seams, later, peak };
};
