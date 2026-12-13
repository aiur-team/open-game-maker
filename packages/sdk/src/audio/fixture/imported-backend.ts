import type { ImportedAudioBackend, ImportedPcmProducer } from '../../external/audio.js';

export type ImportedFixtureKind = ImportedAudioBackend['kind'];

function tone(kind: 'pcm' | 'worklet'): ImportedPcmProducer {
  let sample = 0;
  return {
    channels: 1,
    sampleRate: 48_000,
    start() {
      sample = 0;
    },
    read(count) {
      const frames = new Float32Array(count);
      for (let index = 0; index < count; index += 1) {
        const phase = (2 * Math.PI * 440 * sample++) / 48_000;
        frames[index] = 0.2 * (kind === 'pcm' ? Math.sin(phase) : Math.sin(phase) * Math.sin(phase / 2));
      }
      return [frames];
    },
  };
}

export function importedFixtureBackend(kind: ImportedFixtureKind, mediaPath: string): ImportedAudioBackend {
  return kind === 'media' ? { kind, path: mediaPath, loop: true } : { kind, producer: tone(kind) };
}
