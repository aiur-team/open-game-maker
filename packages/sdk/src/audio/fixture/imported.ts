import { createImportedAudio } from '../../external/audio.js';
import { createAudioGraph } from '../context.js';
import { GM_PAUSE_EVENT, GM_PAUSED_FLAG } from '../unlock.js';

import { importedFixtureBackend, type ImportedFixtureKind } from './imported-backend.js';

/** Two of the scheduler's 10 ms pumps. */
const PUMP_SETTLE_MS = 25;

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function setup(kind: ImportedFixtureKind) {
  const graph = createAudioGraph(window);
  const analyser = graph.context.createAnalyser();
  analyser.fftSize = 1024;
  const zero = graph.context.createGain();
  zero.gain.value = 0;
  graph.master.connect(analyser).connect(zero).connect(graph.context.destination);
  const samples = new Float32Array(analyser.fftSize);
  const player = createImportedAudio(
    {
      context: graph.context,
      buses: graph.buses,
      applySettings(settings) {
        graph.master.gain.value = settings.mute ? 0 : 1;
        graph.soundVolume.gain.value = settings.volume;
        graph.musicVolume.gain.value = settings.musicVolume ?? 1;
      },
    },
    importedFixtureBackend(kind, './sine.mp3'),
  );
  window.__imported = {
    /**
     * RMS of one analyser window the scheduler played without an underrun. A main-thread stall leaves silence (or a
     * late, overlapping block) in the window; the next pump counts it, so a reading is kept only when the count holds
     * from a window before the read until two pumps after it.
     */
    async rms() {
      const windowMs = (1000 * samples.length) / graph.context.sampleRate;
      for (;;) {
        const underruns = player.metrics().underruns;
        await delay(windowMs + PUMP_SETTLE_MS);
        analyser.getFloatTimeDomainData(samples);
        const level = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
        await delay(PUMP_SETTLE_MS);
        if (player.metrics().underruns === underruns) return level;
      }
    },
    settings(mute, value) {
      player.applySettings({ mute, volume: value, musicVolume: value });
    },
    pause(paused) {
      Reflect.set(window, GM_PAUSED_FLAG, paused);
      window.dispatchEvent(new CustomEvent(GM_PAUSE_EVENT, { detail: { paused } }));
    },
    hidden(hidden) {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: hidden ? 'hidden' : 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    },
    exit() {
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
    },
    metrics: player.metrics,
  };
  void graph.context.resume().then(() => player.play());
}

declare global {
  interface Window {
    __imported: {
      rms(): Promise<number>;
      settings(mute: boolean, value: number): void;
      pause(paused: boolean): void;
      hidden(hidden: boolean): void;
      exit(): void;
      metrics(): { sources: number; producerActive: boolean; underruns: number };
    };
  }
}

const requested = new URLSearchParams(window.location.search).get('kind');
const kind = requested === 'media' || requested === 'worklet' ? requested : 'pcm';
document.querySelector('button')?.addEventListener('click', () => setup(kind), { once: true });
